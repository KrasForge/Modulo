package com.modulo.integrations.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

/** Calls tools of one MCP server over streamable HTTP, with Modulo's own credentials for it. */
public class McpClient {
  /** Where the server is. The token and the TLS key are files that the deployment mounts. */
  public record Settings(String url, String tokenFile, String caFile, String clientCertFile, String clientKeyFile) {}

  /** The tool ran and said no. Any other exception means that nobody knows what happened. */
  public static class ToolRefused extends RuntimeException {
    ToolRefused(String message) {
      super(message);
    }
  }

  private static final String PROTOCOL = "2025-03-26";
  private static final int MOST_BYTES = 16 * 1024 * 1024;
  private final ObjectMapper json;
  private final Upstream upstream;
  private final AtomicLong ids = new AtomicLong();

  /** A client, or null if no address or token file is set. A wrong setting stops the start. */
  public static McpClient of(ObjectMapper json, String name, Settings settings) {
    return settings.url().isBlank() || settings.tokenFile().isBlank() ? null : new McpClient(json, name, settings);
  }

  private McpClient(ObjectMapper json, String name, Settings settings) {
    this.json = json;
    this.upstream = new Upstream(name, settings);
  }

  /** The answer of the tool. One that the server keeps as a resource because of its size is fetched. */
  public JsonNode call(String tool, Map<String, ?> arguments) {
    try {
      String session = open();
      JsonNode result = request(session, "tools/call", Map.of("name", tool, "arguments", arguments));
      String text = result.path("content").path(0).path("text").asText("");
      if (result.path("isError").asBoolean()) throw new ToolRefused(text.isBlank() ? tool + " failed" : text);
      JsonNode answer = result.path("structuredContent").isObject() ? result.path("structuredContent") : json.readTree(text);
      String kept = answer.path("spilled").path("uri").asText(
          "noesis.artifact-v1".equals(answer.path("schema").asText()) ? answer.path("uri").asText() : "");
      if (kept.isEmpty()) return answer;
      return json.readTree(request(session, "resources/read", Map.of("uri", kept)).path("contents").path(0).path("text").asText());
    } catch (IOException error) {
      throw new UncheckedIOException(error);
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException("interrupted", stopped);
    }
  }

  private String open() throws IOException, InterruptedException {
    var response = send(null, Map.of("jsonrpc", "2.0", "id", ids.incrementAndGet(), "method", "initialize", "params",
        Map.of("protocolVersion", PROTOCOL, "capabilities", Map.of(), "clientInfo", Map.of("name", "Modulo", "version", "2"))));
    String session = response.headers().firstValue("Mcp-Session-Id").orElse(null);
    read(response);
    try (InputStream ignored = send(session, Map.of("jsonrpc", "2.0", "method", "notifications/initialized")).body()) {
      return session;
    }
  }

  private JsonNode request(String session, String method, Map<String, ?> params) throws IOException, InterruptedException {
    JsonNode message = read(send(session, Map.of("jsonrpc", "2.0", "id", ids.incrementAndGet(), "method", method, "params", params)));
    if (message.has("error")) throw new IOException(method + ": " + message.path("error").path("message").asText());
    return message.path("result");
  }

  private HttpResponse<InputStream> send(String session, Object body) throws IOException, InterruptedException {
    var request = upstream.request("").timeout(Duration.ofSeconds(30))
        .header("Content-Type", "application/json").header("Accept", "application/json, text/event-stream")
        .header("MCP-Protocol-Version", PROTOCOL);
    if (session != null) request.header("Mcp-Session-Id", session);
    var response = upstream.send(request.POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body))).build(),
        HttpResponse.BodyHandlers.ofInputStream());
    if (response.statusCode() / 100 != 2) {
      response.body().close();
      throw new IOException(upstream.host() + " answered " + response.statusCode());
    }
    return response;
  }

  /** The answer, which is the body itself or the one event with an id in a stream. */
  private JsonNode read(HttpResponse<InputStream> response) throws IOException {
    String text;
    try (InputStream body = response.body()) {
      byte[] bytes = body.readNBytes(MOST_BYTES + 1);
      if (bytes.length > MOST_BYTES) throw new IOException("the answer is too large");
      text = new String(bytes, StandardCharsets.UTF_8);
    }
    if (!response.headers().firstValue("Content-Type").orElse("").startsWith("text/event-stream")) return json.readTree(text);
    for (String event : text.replace("\r\n", "\n").split("\n\n")) {
      var data = new StringBuilder();
      event.lines().filter(line -> line.startsWith("data:")).forEach(line -> data.append(line.substring(5)).append('\n'));
      JsonNode message = data.isEmpty() ? null : json.readTree(data.toString());
      if (message != null && message.has("id") && !message.has("method")) return message;
    }
    throw new IOException("the stream ended without an answer");
  }
}
