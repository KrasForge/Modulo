package com.modulo.knowledge;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.noesis.NoesisTls;
import com.modulo.observability.HttpTracing;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Vectors for texts, from Noesis ({@code noesis-embeddings-v1}). Modulo calls no embedding model itself. After a
 * failure nothing is asked for half a minute, so that a search does not wait for a server that is away.
 */
@Component
public class NoesisEmbeddings {
  public static final int MOST_TEXTS = 400;
  public static final int MOST_CHARACTERS = 2000;
  private static final int MOST_BYTES = 16 * 1024 * 1024;
  private static final Duration PAUSE = Duration.ofSeconds(30);

  /** Base64 of little-endian float32 values with length 1, in the order of the texts. */
  public record Vectors(String model, int dimensions, List<String> vectors) {}

  private final URI address;
  private final String key;
  private final ObjectMapper json;
  private final HttpClient http;
  private volatile Long failedAt;

  public NoesisEmbeddings(String url, String key, ObjectMapper json) {
    this(url, key, NoesisTls.Settings.NONE, json);
  }

  @Autowired
  public NoesisEmbeddings(
      @Value("${modulo.noesis.embeddings.url:http://localhost:8100}") String url,
      @Value("${noesis.api-key:}") String key,
      @Value("${modulo.noesis.embeddings.ca-file:${noesis.tls.ca-file:}}") String caFile,
      @Value("${modulo.noesis.embeddings.client-cert-file:${noesis.tls.cert-file:}}") String certFile,
      @Value("${modulo.noesis.embeddings.client-key-file:${noesis.tls.key-file:}}") String keyFile,
      ObjectMapper json) {
    this(url, key, new NoesisTls.Settings(caFile, certFile, keyFile), json);
  }

  public NoesisEmbeddings(String url, String key, NoesisTls.Settings tls, ObjectMapper json) {
    URI base = NoesisTls.validateEndpoint("modulo.noesis.embeddings", url == null ? "" : url.strip().replaceAll("/+$", ""));
    this.address = base == null ? null : URI.create(base + "/api/v1/embeddings");
    this.key = key == null ? "" : key.strip();
    this.json = json;
    this.http = NoesisTls.configure(
        HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)),
        "modulo.noesis.embeddings",
        base,
        tls).build();
  }

  /** Noesis answers only to a key that has {@code embeddings:create}. */
  public boolean configured() {
    return address != null && !key.isEmpty();
  }

  /** False while the last failure is less than half a minute old. */
  public boolean reachable() {
    Long failed = failedAt;
    return configured() && (failed == null || System.nanoTime() - failed > PAUSE.toNanos());
  }

  public Vectors embed(List<String> texts) {
    if (texts.size() > MOST_TEXTS) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "EMBEDDING_TOO_MANY_TEXTS");
    if (!configured()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "EMBEDDINGS_NOT_CONFIGURED");
    if (texts.isEmpty()) return new Vectors("", 0, List.of());
    if (!reachable()) throw unavailable();
    try {
      var body = json.writeValueAsBytes(Map.of("texts", texts.stream().map(NoesisEmbeddings::clip).toList()));
      var request = HttpRequest.newBuilder(address).timeout(Duration.ofSeconds(60)).header("Authorization", "Bearer " + key)
          .header("Content-Type", "application/json").header("Accept", "application/json").POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
      var response = HttpTracing.send(http, request, HttpResponse.BodyHandlers.ofInputStream());
      byte[] read;
      try (InputStream in = response.body()) {
        read = in.readNBytes(MOST_BYTES + 1);
      }
      JsonNode answer = response.statusCode() == 200 && read.length <= MOST_BYTES ? json.readTree(read) : json.createObjectNode();
      JsonNode vectors = answer.path("vectors");
      int dimensions = answer.path("dimensions").asInt();
      if (!"noesis-embeddings-v1".equals(answer.path("contract").asText()) || vectors.size() != texts.size() || dimensions < 1 || dimensions > 4096
          || answer.path("model").asText().isBlank() || answer.path("model").asText().length() > 160) throw new java.io.IOException("answered " + response.statusCode());
      var result = new ArrayList<String>(vectors.size());
      for (JsonNode vector : vectors) result.add(vector.asText());
      failedAt = null;
      return new Vectors(answer.path("model").asText(), dimensions, List.copyOf(result));
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      throw unavailable();
    } catch (java.io.IOException failure) {
      failedAt = System.nanoTime();
      throw unavailable();
    }
  }

  /** Noesis takes 2000 characters; the model reads less than that. */
  public static String clip(String text) {
    if (text.length() <= MOST_CHARACTERS) return text;
    return text.substring(0, Character.isHighSurrogate(text.charAt(MOST_CHARACTERS - 1)) ? MOST_CHARACTERS - 1 : MOST_CHARACTERS);
  }

  private static ResponseStatusException unavailable() {
    return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "EMBEDDINGS_UNAVAILABLE");
  }
}
