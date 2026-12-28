package com.modulo.career;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.inbox.InboxException;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.security.DatabaseOwner;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Where the worker of the career workflows reports. Its token opens only this, and without one configured there is no such route. */
@RestController
@RequestMapping("/api/public/career/events")
public class CareerWorkerController {
  private final CareerRuns runs;
  private final String tokenFile;

  public CareerWorkerController(CareerRuns runs, @Value("${modulo.career.worker-token-file:}") String tokenFile) {
    this.runs = runs;
    this.tokenFile = tokenFile;
  }

  @PostMapping
  public ResponseEntity<Void> event(@RequestHeader(value = "Authorization", required = false) String authorization, @RequestBody byte[] body) throws IOException {
    check(authorization);
    if (body.length > 24 * 1024 * 1024) throw CareerService.refuse(HttpStatus.PAYLOAD_TOO_LARGE, "CareerEventTooLarge");
    JsonNode event;
    try {
      event = new com.fasterxml.jackson.databind.ObjectMapper().readTree(body);
    } catch (com.fasterxml.jackson.core.JsonProcessingException unreadable) {
      throw CareerService.refuse(HttpStatus.BAD_REQUEST, "UnknownCareerEvent");
    }
    // Nobody is signed in. The owner is the one who started the run, and every query names them.
    DatabaseOwner.asSystem(() -> { runs.event(event); return null; });
    return ResponseEntity.accepted().build();
  }

  private void check(String authorization) {
    if (tokenFile.isBlank()) throw CareerService.refuse(HttpStatus.NOT_FOUND, "NotFound");
    String token;
    try {
      token = Files.readString(Path.of(tokenFile), StandardCharsets.UTF_8).strip();
    } catch (IOException unreadable) {
      throw CareerService.refuse(HttpStatus.SERVICE_UNAVAILABLE, "TokenUnreadable");
    }
    if (token.length() < 32) throw CareerService.refuse(HttpStatus.NOT_FOUND, "NotFound");
    if (authorization == null || !MessageDigest.isEqual(("Bearer " + token).getBytes(StandardCharsets.UTF_8), authorization.getBytes(StandardCharsets.UTF_8))) {
      throw CareerService.refuse(HttpStatus.FORBIDDEN, "Forbidden");
    }
  }

  @ExceptionHandler(InboxException.class)
  ResponseEntity<Map<String, String>> refused(InboxException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason()));
  }

  /** The worker asks again after a 5xx. */
  @ExceptionHandler(PraxisException.class)
  ResponseEntity<Map<String, String>> unavailable(PraxisException refusal) {
    return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(Map.of("code", refusal.code()));
  }
}
