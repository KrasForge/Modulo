package com.modulo.swe;

import java.util.Map;

/** A refusal with a code that the workspace explains, and what it is about. */
public class SweProblem extends RuntimeException {
  private final int status;
  private final transient Map<String, Object> details;

  SweProblem(int status, String code) {
    this(status, code, Map.of());
  }

  SweProblem(int status, String code, Map<String, Object> details) {
    super(code);
    this.status = status;
    this.details = details;
  }

  int status() {
    return status;
  }

  Map<String, Object> details() {
    return details;
  }
}
