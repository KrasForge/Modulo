package com.modulo.integrations.techne;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.integrations.mcp.Upstream;
import com.modulo.integrations.praxis.PraxisException;
import java.io.IOException;
import java.io.InputStream;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * The playbooks installed on the Techne worker ({@code GET /v1/playbooks}, {@code techne.catalogue-v1}).
 * An entry says what a mission may ask for and what it is allowed to do, so it is never taken from a browser.
 */
@Component
public class MissionCatalogue {
  private static final int MOST_BYTES = 4 * 1024 * 1024;
  private static final Duration FRESH = Duration.ofMinutes(1);

  private record Read(List<JsonNode> playbooks, long at) {}

  private final ObjectMapper json;
  private final Upstream worker;
  private volatile Read last;

  @Autowired
  public MissionCatalogue(ObjectMapper json, @Value("${modulo.techne.url:}") String url, @Value("${modulo.techne.token-file:}") String token,
      @Value("${modulo.techne.ca-file:}") String ca, @Value("${modulo.techne.client-cert-file:}") String certificate,
      @Value("${modulo.techne.client-key-file:}") String key) {
    this.json = json;
    this.worker = url.isBlank() ? null : new Upstream("modulo.techne", new McpClient.Settings(url, token, ca, certificate, key));
  }

  public boolean configured() {
    return worker != null;
  }

  /** At most a minute old. A mission of a version that is gone by then is refused by Techne. */
  public List<JsonNode> playbooks() {
    if (worker == null) throw new PraxisException(503, "techne_not_configured", null, null);
    Read known = last;
    if (known != null && System.nanoTime() - known.at() < FRESH.toNanos()) return known.playbooks();
    try {
      var response = worker.send(worker.request("/v1/playbooks").timeout(Duration.ofSeconds(10)).header("Accept", "application/json").GET().build(),
          HttpResponse.BodyHandlers.ofInputStream());
      byte[] body;
      try (InputStream in = response.body()) {
        body = in.readNBytes(MOST_BYTES + 1);
      }
      JsonNode found = response.statusCode() == 200 && body.length <= MOST_BYTES ? json.readTree(body) : json.createObjectNode();
      if (!"techne.catalogue-v1".equals(found.path("schema").asText()) || !found.path("playbooks").isArray()) {
        throw new IOException("answered " + response.statusCode() + " without a catalogue");
      }
      var playbooks = new ArrayList<JsonNode>();
      found.path("playbooks").forEach(playbooks::add);
      last = new Read(List.copyOf(playbooks), System.nanoTime());
      return last.playbooks();
    } catch (IOException error) {
      throw new PraxisException("techne_unavailable", error);
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      throw new PraxisException("techne_unavailable", stopped);
    }
  }

  public Optional<JsonNode> find(String name) {
    return playbooks().stream().filter(playbook -> playbook.path("name").asText().equals(name)).findFirst();
  }
}
