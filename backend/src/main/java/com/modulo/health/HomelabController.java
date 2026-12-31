package com.modulo.health;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The state of the server for the workbench "Homelab & Oikos Ops". The host writes it into a file (Oikos,
 * {@code hosts/netcup-v1/homelab.nix}); Modulo has no rights there. It can only leave an empty file that asks for the restore
 * drill, which has no parameters. What the host could not read is null, and nothing here fills it in.
 */
@RestController
@RequestMapping("/api/host/homelab")
@PreAuthorize("hasRole('ADMIN')")
public class HomelabController {
  static final String SCHEMA = "oikos.homelab-v1";
  private static final long MOST_BYTES = 1 << 20;

  private final Path status;
  private final Path drillRequest;
  private final ObjectMapper json;

  public HomelabController(@Value("${modulo.homelab.status-file:/run/oikos-homelab/status.json}") Path status,
      @Value("${modulo.homelab.drill-request:/run/oikos-homelab/requests/backup-drill}") Path drillRequest, ObjectMapper json) {
    this.status = status;
    this.drillRequest = drillRequest;
    this.json = json;
  }

  @GetMapping
  public ResponseEntity<?> status() {
    try {
      if (!Files.isRegularFile(status)) return problem(404, "homelab_not_connected");
      if (Files.size(status) > MOST_BYTES) return problem(502, "homelab_status_unreadable");
      JsonNode said = json.readTree(Files.readAllBytes(status));
      if (said == null || !SCHEMA.equals(said.path("schema").asText())) return problem(502, "homelab_status_unreadable");
      return ResponseEntity.ok(said);
    } catch (IOException unreadable) {
      return problem(502, "homelab_status_unreadable");
    }
  }

  @PostMapping("/backup-drill")
  public ResponseEntity<?> drill() {
    if (!Files.isDirectory(drillRequest.getParent())) return problem(404, "homelab_not_connected");
    try {
      Files.createFile(drillRequest);
    } catch (FileAlreadyExistsException waiting) {
      // Asked twice is asked once.
    } catch (IOException refused) {
      return problem(502, "drill_request_failed");
    }
    return ResponseEntity.accepted().body(Map.of("state", "asked"));
  }

  private static ResponseEntity<Map<String, String>> problem(int status, String code) {
    return ResponseEntity.status(status).body(Map.of("code", code));
  }
}
