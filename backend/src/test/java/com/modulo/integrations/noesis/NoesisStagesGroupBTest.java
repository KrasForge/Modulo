package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class NoesisStagesGroupBTest {
  private final ObjectMapper json = new ObjectMapper();

  @Test
  void problemSolvingRestrictsStepKindsAndFields() {
    // stages-group-b/REQ-021
    ObjectNode hyp = json.createObjectNode();
    hyp.put("kind", "hypothesis");
    hyp.put("summary", "Pool exhausted");
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", hyp));

    ObjectNode prop = json.createObjectNode();
    prop.put("kind", "proposal");
    prop.put("summary", "Raise pool cap");
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", prop));

    ObjectNode attempt = json.createObjectNode();
    attempt.put("kind", "reported_attempt");
    attempt.put("observation", "Latency dropped");
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", attempt));

    ObjectNode verified = json.createObjectNode();
    verified.put("kind", "verification");
    verified.put("observation", "200 OK under load");
    verified.put("passed", true);
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", verified));

    ObjectNode invalidKind = json.createObjectNode();
    invalidKind.put("kind", "freeform_note");
    NoesisIntakeBridge.BridgeException badKind = assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", invalidKind));
    assertEquals(HttpStatus.BAD_REQUEST, badKind.status());
    assertEquals("NOESIS_INVALID_PROBLEM_STEP_KIND", badKind.code());

    ObjectNode badHyp = json.createObjectNode();
    badHyp.put("kind", "hypothesis");
    badHyp.put("observation", "not allowed");
    assertEquals("NOESIS_INVALID_PROBLEM_STEP_FIELDS", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", badHyp)).code());

    ObjectNode badVer = json.createObjectNode();
    badVer.put("kind", "verification");
    badVer.put("observation", "checked");
    assertEquals("NOESIS_INVALID_PROBLEM_STEP_FIELDS", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("record_problem_step", badVer)).code());
  }

  @Test
  void decisionSupportValidatesDecimalWeights() {
    // stages-group-b/REQ-022
    ObjectNode valid = json.createObjectNode();
    ObjectNode weights = valid.putObject("weights");
    weights.put("cost", "0.1");
    weights.put("latency", "0.2");
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("calculate_decision_sensitivity", valid));
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("revise_research_decision", valid));

    ObjectNode boolWeight = json.createObjectNode();
    boolWeight.putObject("weights").put("cost", true);
    assertEquals("NOESIS_INVALID_DECIMAL_INPUT", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("calculate_decision_sensitivity", boolWeight)).code());

    ObjectNode nanWeight = json.createObjectNode();
    nanWeight.putObject("weights").put("cost", "NaN");
    assertEquals("NOESIS_INVALID_DECIMAL_INPUT", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("revise_research_decision", nanWeight)).code());

    ObjectNode hugeWeight = json.createObjectNode();
    hugeWeight.putObject("weights").put("cost", "1e200");
    assertEquals("NOESIS_INVALID_DECIMAL_INPUT", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("calculate_decision_sensitivity", hugeWeight)).code());
  }

  @Test
  void creationEnforcesTypedBlocksAndNoPublication() {
    // stages-group-b/REQ-023
    ObjectNode valid = json.createObjectNode();
    ArrayNode blocks = valid.putObject("composition").putArray("blocks");
    blocks.addObject().put("kind", "cited_fact").put("text", "Fact").putArray("citations").add("src-1");
    blocks.addObject().put("kind", "quote").put("text", "Quote").put("source", "PEP 20");
    blocks.addObject().put("kind", "derived_figure").put("text", "3.2x").put("run_id", "run-1");
    blocks.addObject().put("kind", "author_thesis").put("text", "Thesis");
    blocks.addObject().put("kind", "open_question").put("text", "Question?");
    assertDoesNotThrow(() -> NoesisIntakeBridge.validateGroupBArguments("start_intake_creation", valid));

    ObjectNode badBlock = json.createObjectNode();
    badBlock.putObject("composition").putArray("blocks").addObject().put("kind", "opinion").put("text", "bad");
    assertEquals("NOESIS_INVALID_COMPOSITION_BLOCK_KIND", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("start_intake_creation", badBlock)).code());

    ObjectNode uncited = json.createObjectNode();
    uncited.putObject("composition").putArray("blocks").addObject().put("kind", "cited_fact").put("text", "no cite");
    assertEquals("NOESIS_UNCITED_EVIDENCE_BLOCK", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("command_intake_creation", uncited)).code());

    ObjectNode publishAttempt = json.createObjectNode();
    publishAttempt.put("publication_authorized", true);
    assertEquals("NOESIS_PUBLICATION_FORBIDDEN", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("export_intake_creation", publishAttempt)).code());

    ObjectNode missingFlag = json.createObjectNode();
    missingFlag.put("sha256", "abc");
    JsonNode enforced = NoesisIntakeBridge.enforceGroupBResponse("export_intake_creation", missingFlag);
    assertFalse(enforced.path("publication_authorized").asBoolean(true));

    ObjectNode badResponse = json.createObjectNode();
    badResponse.put("publication_authorized", true);
    assertEquals("NOESIS_PUBLICATION_UNAUTHORIZED_RESPONSE", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.enforceGroupBResponse("export_intake_creation", badResponse)).code());
  }

  @Test
  void externalizationKeepsPublicationAuthorizedFalse() {
    // stages-group-b/REQ-024
    ObjectNode publishAttempt = json.createObjectNode();
    publishAttempt.put("publication_authorized", true);
    assertEquals("NOESIS_PUBLICATION_FORBIDDEN", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("promote_problem_playbook", publishAttempt)).code());
    assertEquals("NOESIS_PUBLICATION_FORBIDDEN", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.validateGroupBArguments("start_guided_playbook_run", publishAttempt)).code());

    ObjectNode missingFlag = json.createObjectNode();
    missingFlag.put("artifact_hash", "deadbeef");
    JsonNode enforced = NoesisIntakeBridge.enforceGroupBResponse("command_guided_playbook_run", missingFlag);
    assertFalse(enforced.path("publication_authorized").asBoolean(true));

    ObjectNode unauthorizedResp = json.createObjectNode();
    unauthorizedResp.put("publication_authorized", true);
    assertEquals("NOESIS_PUBLICATION_UNAUTHORIZED_RESPONSE", assertThrows(
        NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.enforceGroupBResponse("promote_problem_playbook", unauthorizedResp)).code());
  }
}
