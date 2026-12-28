package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;

/**
 * The card for one job application that waits in the browser (ADR-0023, CAREER-110). Its digest is that of the
 * staged application, which names the address, both PDFs and the state of the form. So the usual
 * {@code modulo.signoff-v1} of the inbox covers exactly these, and Praxis and the browser check it.
 */
public final class JobApplicationCards {
  public static final String KIND = "job_application_preview";
  /** A signed policy under which applications go out without a signature of their own (CAREER-111). */
  public static final String STANDING = "career_standing_permission";
  /** The browser waits for a person, for a captcha for example. */
  public static final String TAKEOVER = "career_takeover";
  public static final java.util.Set<String> KINDS = java.util.Set.of(KIND, STANDING, TAKEOVER);
  public static final String SOURCE = "praxis";
  public static final String STAGED_SCHEMA = "aristoteles.career.staged_application-v1";
  static final Pattern RUN = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}");
  private static final Pattern DIGEST = Pattern.compile("[0-9a-f]{64}");
  private static final Pattern ARTIFACT = Pattern.compile("artifact://sha256:[0-9a-f]{64}");
  private static final List<String> DIGESTS = List.of("bundle_sha256", "apply_url_sha256", "staged_form_state_sha256");
  private static final List<String> ARTIFACTS = List.of("cv_pdf_artifact", "cover_pdf_artifact",
      "presubmit_screenshot_artifact", "form_fields_artifact", "encrypted_storage_state_artifact");
  private static final int FIELDS = DIGESTS.size() + ARTIFACTS.size() + 6;

  private JobApplicationCards() {}

  /** Refuses anything that is not a complete staged application behind a closed submit lock. */
  public static void requireStaged(JsonNode staged) {
    boolean valid = staged != null && staged.isObject() && staged.size() == FIELDS
        && STAGED_SCHEMA.equals(staged.path("schema").asText())
        && staged.path("run_id").isTextual() && RUN.matcher(staged.path("run_id").asText()).matches()
        && DIGESTS.stream().allMatch(key -> matches(staged, key, DIGEST))
        && ARTIFACTS.stream().allMatch(key -> matches(staged, key, ARTIFACT))
        && staged.path("ats_driver").isTextual() && staged.path("wizard_steps").isInt()
        && staged.path("unresolved_human_questions").isArray()
        && staged.path("submit_interceptor_locked").isBoolean() && staged.path("submit_interceptor_locked").asBoolean();
    if (!valid) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
  }

  /** An application with an open question can be refused, not approved. */
  static void requireCard(JsonNode payload) {
    JsonNode staged = payload == null ? null : payload.path("staged");
    requireStaged(staged);
    boolean open = !staged.path("unresolved_human_questions").isEmpty();
    JsonNode actions = payload.path("actions");
    boolean approvable = false;
    for (JsonNode action : actions) approvable |= "APPROVED".equals(action.asText());
    if (!actions.isArray() || open && approvable) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
  }

  private static boolean matches(JsonNode staged, String key, Pattern pattern) {
    return staged.path(key).isTextual() && pattern.matcher(staged.path(key).asText()).matches();
  }
}
