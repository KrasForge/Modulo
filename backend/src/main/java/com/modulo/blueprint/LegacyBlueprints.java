package com.modulo.blueprint;

import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Whether this server still runs Blueprints. With {@code MODULO_LEGACY_BLUEPRINTS=false} nothing starts, continues or
 * changes one any more. They and their runs can still be read, for the migration to Praxis and for comparing.
 */
@RestController
public class LegacyBlueprints {
  public static final String PROPERTY = "modulo.legacy-blueprints";
  private final boolean running;

  public LegacyBlueprints(@Value("${" + PROPERTY + ":true}") boolean running) {
    this.running = running;
  }

  public boolean running() {
    return running;
  }

  public void require() {
    if (!running) throw new ResponseStatusException(HttpStatus.CONFLICT, "BLUEPRINTS_FROZEN");
  }

  @GetMapping("/api/blueprint-status")
  public Map<String, Object> status() {
    return Map.of("running", running);
  }
}
