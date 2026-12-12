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
  void floatingPointPayloadsAreRefusedRatherThanGuessed() throws Exception {
    var effect = json.readTree("{\"effect_id\":\"e\",\"process_id\":\"p\",\"attempt_id\":\"a\",\"kind\":\"k\",\"target\":\"t\","
        + "\"payload\":{\"x\":1.5}}");
    assertThatThrownBy(() -> PraxisEvidence.effectDigest(effect)).hasMessage("praxis_effect_unsignable");
  }
}
