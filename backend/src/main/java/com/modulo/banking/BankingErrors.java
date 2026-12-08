package com.modulo.banking;

import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Banking failures as stable codes the client can explain (never upstream bodies or stack traces). */
@RestControllerAdvice(assignableTypes = BankingController.class)
public class BankingErrors {
  @ExceptionHandler(ResponseStatusException.class)
  public ResponseEntity<Map<String, String>> error(ResponseStatusException error) {
    String reason = error.getReason() == null ? "BANKING_FAILED" : error.getReason();
    return ResponseEntity.status(error.getStatusCode()).cacheControl(CacheControl.noStore())
        .body(Map.of("code", reason.split(":")[0].strip()));
  }
}
