package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Dedicated Modulo endpoint for {@code distill_session_artifacts} outside the intake allowlist. */
@RestController
@RequestMapping("/api/integrations/noesis")
@PreAuthorize("isAuthenticated()")
public class NoesisDistillController {
  private static final int MAX_BODY = 262_144;

  private final AuthenticatedUserService users;
  private final NoesisIntakeBridge bridge;
  private final ObjectMapper json;

  public NoesisDistillController(
      AuthenticatedUserService users, NoesisIntakeBridge bridge, ObjectMapper json) {
    this.users = users;
    this.bridge = bridge;
    this.json = json;
  }

  public record BridgeError(String code) {}

  @PostMapping("/distill")
  public ResponseEntity<JsonNode> distill(HttpServletRequest input) throws IOException {
    byte[] bytes = input.getInputStream().readNBytes(MAX_BODY + 1);
    if (bytes.length > MAX_BODY) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.PAYLOAD_TOO_LARGE, "NOESIS_CALL_TOO_LARGE");
    }
    JsonNode payload;
    try {
      payload = json.readTree(bytes);
    } catch (IOException error) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CALL_INVALID");
    }
    if (payload == null || !payload.isObject()) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CALL_INVALID");
    }
    long userId = users.requireUserId();
    String enclave = bridge.resolveServerEnclave();
    JsonNode result = bridge.distill(userId, enclave, payload);
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
  }

  @ExceptionHandler(NoesisIntakeBridge.BridgeException.class)
  public ResponseEntity<BridgeError> error(NoesisIntakeBridge.BridgeException error) {
    return ResponseEntity.status(error.status()).cacheControl(CacheControl.noStore())
        .body(new BridgeError(error.code()));
  }
}
