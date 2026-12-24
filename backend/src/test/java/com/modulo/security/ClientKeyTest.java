package com.modulo.security;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ClientKeyTest {
    @Test
    void takesOnlyPlainKeys() {
        assertThat(ClientKey.of(null)).isNull();
        assertThat(ClientKey.of("")).isNull();
        assertThat(ClientKey.of("3f1c2b7e-0000-4000-8000-000000000001")).startsWith("3f1c");
        for (String wrong : new String[]{"short", "with space 12", "x".repeat(65), "line\nbreak12"}) {
            assertThatThrownBy(() -> ClientKey.of(wrong)).isInstanceOfSatisfying(ResponseStatusException.class,
                    (refused) -> assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
    }
}
