package com.modulo.integrations.praxis;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Where the {@code message_send} adapter of Praxis delivers. There is no session: the bearer token of the
 * adapter says that it is Praxis, and without a configured token the route does not exist.
 */
@RestController
@RequestMapping("/api/public/praxis/messages")
public class PraxisCommandController {
  private final PraxisCommands commands;
  private final String tokenFile;

  public PraxisCommandController(PraxisCommands commands, @Value("${modulo.praxis.command-token-file:}") String tokenFile) {
    this.commands = commands;
    this.tokenFile = tokenFile;
  }

  record Message(String destination, String text, String idempotency_key, String process_id) {}

  @PostMapping
  public ResponseEntity<?> deliver(@RequestHeader(value = "Authorization", required = false) String authorization, @RequestBody Message message) {
    check(authorization);
    commands.run(message.idempotency_key(), message.destination(), message.process_id(), message.text());
    return ResponseEntity.ok(delivered(message.idempotency_key()));
  }

  @GetMapping("/{key}")
  public ResponseEntity<?> look(@RequestHeader(value = "Authorization", required = false) String authorization, @PathVariable String key) {
    check(authorization);
    if (!commands.done(key)) throw new PraxisException(404, "message_not_found");
    return ResponseEntity.ok(delivered(key));
  }

  private static Map<String, Object> delivered(String key) {
    return Map.of("id", key, "delivered", true);
  }

  private void check(String authorization) {
    if (tokenFile.isBlank()) throw new PraxisException(404, "not_found");
    byte[] expected;
    try {
      String token = Files.readString(Path.of(tokenFile), StandardCharsets.UTF_8).strip();
      if (token.length() < 16) throw new PraxisException(404, "not_found");
      expected = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
    } catch (IOException unreadable) {
      throw new PraxisException(503, "token_unreadable");
    }
    if (authorization == null || !MessageDigest.isEqual(expected, authorization.getBytes(StandardCharsets.UTF_8))) throw new PraxisException(403, "forbidden");
  }
}
