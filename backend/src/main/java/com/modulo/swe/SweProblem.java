package com.modulo.swe;

import java.util.Map;

/** A refusal with a code that the workspace explains, and what it is about. */
public class SweProblem extends RuntimeException {
  private final int status;
  private final transient Map<String, Object> details;

  public SweProblem(int status, String code) {
    this(status, code, Map.of());
  }

  public SweProblem(int status, String code, Map<String, Object> details) {
    super(code);
    this.status = status;
    this.details = details;
  }

  public int status() {
    return status;
  }

  public Map<String, Object> details() {
    return details;
  }
}
