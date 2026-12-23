package com.modulo.evidence;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The reason is a fixed code, for example {@code EvidenceMoved}. */
class EvidenceException extends ResponseStatusException {
  EvidenceException(HttpStatus status, String code) {
    super(status, code);
  }
}
