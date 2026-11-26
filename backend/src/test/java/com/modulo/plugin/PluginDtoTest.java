package com.modulo.plugin;

import com.modulo.plugin.submission.ValidationResult;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("Plugin DTO/Value Object Tests")
class PluginDtoTest {

    @Test
    void validationResultTracksErrorsAndWarnings() {
        ValidationResult result = new ValidationResult();
        assertThat(result.isValid()).isTrue();
        assertThat(result.hasIssues()).isFalse();

        result.addWarning("minor");
        assertThat(result.isValid()).isTrue();
        assertThat(result.hasIssues()).isTrue();
        assertThat(result.getWarnings()).contains("minor");

        result.addError("major");
        assertThat(result.isValid()).isFalse();
        assertThat(result.getErrors()).contains("major");

        result.setSecurityCheckPassed(true);
        result.setCompatibilityCheckPassed(false);
        assertThat(result.isSecurityCheckPassed()).isTrue();
        assertThat(result.isCompatibilityCheckPassed()).isFalse();
    }
}
