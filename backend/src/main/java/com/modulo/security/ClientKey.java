package com.modulo.security;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.regex.Pattern;

/** The header {@code Idempotency-Key}: the same request sent twice under one key is carried out once. */
public final class ClientKey {
    public static final String HEADER = "Idempotency-Key";
    private static final Pattern VALID = Pattern.compile("[A-Za-z0-9_-]{8,64}");

    private ClientKey() {}

    /** The key, or null if none was sent. */
    public static String of(String header) {
        if (header == null || header.isBlank()) return null;
        if (!VALID.matcher(header).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, HEADER + " takes 8 to 64 letters, digits, hyphens or underscores");
        }
        return header;
    }
}
