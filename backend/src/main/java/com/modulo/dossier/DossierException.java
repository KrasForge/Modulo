package com.modulo.dossier;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The reason is a code for the client. */
class DossierException extends ResponseStatusException {
  final String detail;

  DossierException(HttpStatus status, String code, String detail) {
    super(status, code);
    this.detail = detail;
  }
}
