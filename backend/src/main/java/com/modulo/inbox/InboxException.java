package com.modulo.inbox;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The reason is a fixed code, for example {@code ArtifactDrift}. */
public class InboxException extends ResponseStatusException {
  public InboxException(HttpStatus status, String code) {
    super(status, code);
  }
}
