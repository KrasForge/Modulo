package com.modulo.swe;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Also for the start of a run in the controller of Praxis, which the hill gate can refuse. */
@RestControllerAdvice
class SweErrors {
  @ExceptionHandler(SweProblem.class)
  ResponseEntity<Map<String, Object>> refused(SweProblem problem) {
    Map<String, Object> body = new LinkedHashMap<>(problem.details());
    body.put("code", problem.getMessage());
    return ResponseEntity.status(problem.status()).cacheControl(CacheControl.noStore()).body(body);
  }
}
