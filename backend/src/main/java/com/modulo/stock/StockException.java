package com.modulo.stock;

import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The reason is a code for the client; {@code parts} are the ones it is about. */
class StockException extends ResponseStatusException {
  final transient List<String> parts;

  StockException(HttpStatus status, String code, List<String> parts) {
    super(status, code);
    this.parts = parts;
  }

  StockException(HttpStatus status, String code) {
    this(status, code, List.of());
  }
}
