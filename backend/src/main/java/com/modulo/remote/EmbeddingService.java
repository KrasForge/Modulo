package com.modulo.remote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Multilingual sentence embeddings from the local embedding sidecar (Oikos clusters/netcup-compose/embeddings/server.py),
 * used by the Daily Briefing to recognise the same story across languages. The sidecar URL is fixed
 * configuration (loopback), never user input. Vectors are cached per text (LRU), so a briefing only
 * embeds what is new.
 */
@Service
public class EmbeddingService {
  public static final int MAX_TEXTS = 400;
  public static final int MAX_CHARS = 2000;
  private static final int CACHE_ENTRIES = 10_000;

  private final URI endpoint;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
  private final ObjectMapper json = new ObjectMapper();
  private volatile String model = "";
  private final Map<String, String> cache = new LinkedHashMap<>(1024, 0.75f, true) {
    @Override protected boolean removeEldestEntry(Map.Entry<String, String> eldest) { return size() > CACHE_ENTRIES; }
  };

  public EmbeddingService(@Value("${modulo.embeddings.url:http://127.0.0.1:8110}") String url) {
    this.endpoint = URI.create(url.replaceAll("/$", "") + "/embed");
  }

  public record Result(String model, List<String> vectors) {}

  /** Base64 float32 vectors (L2-normalised) for the texts, in order. */
  public Result embed(List<String> texts) {
    if (texts.size() > MAX_TEXTS) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "EMBEDDING_TOO_MANY_TEXTS");
    List<String> clipped = texts.stream().map(text -> text.length() > MAX_CHARS ? text.substring(0, MAX_CHARS) : text).toList();
    String[] vectors = new String[clipped.size()];
    List<Integer> missing = new ArrayList<>();
    synchronized (cache) {
      for (int index = 0; index < clipped.size(); index++) {
        String hit = cache.get(key(clipped.get(index)));
        if (hit != null) vectors[index] = hit; else missing.add(index);
      }
    }
    if (!missing.isEmpty()) {
      List<String> batch = missing.stream().map(clipped::get).toList();
      JsonNode body = call(batch);
      JsonNode returned = body.path("vectors");
      if (!returned.isArray() || returned.size() != batch.size()) throw unavailable();
      model = body.path("model").asText(model);
      synchronized (cache) {
        for (int position = 0; position < missing.size(); position++) {
          String vector = returned.get(position).asText();
          vectors[missing.get(position)] = vector;
          cache.put(key(batch.get(position)), vector);
        }
      }
    }
    return new Result(model, List.of(vectors));
  }

  private JsonNode call(List<String> texts) {
    try {
      HttpRequest request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(60))
          .header("Content-Type", "application/json")
          .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(Map.of("texts", texts)), StandardCharsets.UTF_8)).build();
      HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      if (response.statusCode() != 200) throw unavailable();
      return json.readTree(response.body());
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      throw unavailable();
    } catch (ResponseStatusException passThrough) {
      throw passThrough;
    } catch (Exception failure) {
      throw unavailable();
    }
  }

  private static ResponseStatusException unavailable() { return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "EMBEDDINGS_UNAVAILABLE"); }

  private static String key(String text) {
    try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))); }
    catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
  }
}
