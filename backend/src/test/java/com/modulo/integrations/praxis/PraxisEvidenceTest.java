package com.modulo.integrations.praxis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

/** The evidence digest must equal Praxis' {@code effect_digest} byte for byte. */
class PraxisEvidenceTest {
  private final ObjectMapper json = new ObjectMapper();

  @Test
  void matchesPraxisPythonDigestIncludingEscapesUnicodeAndKeyOrder() throws Exception {
    // Computed with praxis.host.decisions.effect_digest (Python json.dumps sort_keys, ensure_ascii=False).
    var effect = json.readTree("{\"effect_id\":\"e-1\",\"process_id\":\"p-1\",\"attempt_id\":\"a-1\",\"kind\":\"message_send\","
        + "\"target\":\"ops\",\"version\":3,\"status\":\"proposed\",\"payload\":{\"text\":\"shipped ✓ \\\"quoted\\\"\",\"n\":3,"
        + "\"nested\":{\"b\":[1,\"x\\n\\t\",null,true,-7],\"a\":\"\\u0001\\u001f/é\"}}}");
    assertThat(PraxisEvidence.canonical(json.readTree("{\"b\":1,\"a\":{\"d\":\"\\u0001\",\"c\":[]}}")))
        .isEqualTo("{\"a\":{\"c\":[],\"d\":\"\\u0001\"},\"b\":1}");
    assertThat(PraxisEvidence.effectDigest(effect))
        .isEqualTo("608105a7f1b3705b8f810cadb326b4a663a705b68a438b7f5fc939c9433e7538");
  }

  @Test
  void floatsArePrintedExactlyAsPythonReprPrintsThem() {
    double[] values = {1.5, 0.1, 1.0, -0.0, 0.0, 100.0, 1e16, 1.5e16, 1e-05, 0.0001, 123456789012345.6,
        1234567890123456.7, 2.5e-07, -3.75, 1.0 / 3, 9007199254740992.0, 1e22, 5e-324, 1.7976931348623157e308,
        0.30000000000000004};
    String[] python = {"1.5", "0.1", "1.0", "-0.0", "0.0", "100.0", "1e+16", "1.5e+16", "1e-05", "0.0001",
        "123456789012345.6", "1234567890123456.8", "2.5e-07", "-3.75", "0.3333333333333333", "9007199254740992.0",
        "1e+22", "5e-324", "1.7976931348623157e+308", "0.30000000000000004"};
    for (int i = 0; i < values.length; i++) {
      assertThat(PraxisEvidence.pythonRepr(values[i])).as("repr of %s", values[i]).isEqualTo(python[i]);
    }
    assertThatThrownBy(() -> PraxisEvidence.pythonRepr(Double.NaN)).hasMessage("praxis_effect_unsignable");
  }

  @Test
  void aPayloadWithFloatsMatchesPraxisDigest() throws Exception {
    // praxis.host.decisions.effect_digest of the same effect, computed in Python.
    var effect = json.readTree("{\"effect_id\":\"e\",\"process_id\":\"p\",\"attempt_id\":\"a\",\"kind\":\"k\","
        + "\"target\":\"t\",\"payload\":{\"ratio\":0.1,\"big\":1.5e16,\"tiny\":2.5e-07,\"whole\":2.0}}");
    assertThat(PraxisEvidence.effectDigest(effect)).isEqualTo("b4d4d2bb91c586ddcd2f03d05fc6ae95643068a826d319ae0f4ffa9495eb20e6");
  }
}
