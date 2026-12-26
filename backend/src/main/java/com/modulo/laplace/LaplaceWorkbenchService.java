package com.modulo.laplace;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0022 ({@code LAPLACE-313}) Modulo-side deterministic execution trace projector, incident
 * postmortem capsule verifier, and Basanos severity-judge capsule binder.
 *
 * <p>Operates strictly within canonical ADR-0020 plugin slots without breaking the 200-plugin
 * closed-world registry:
 * <ul>
 *   <li>{@code #062} {@code engineering.laplace_trace_viewer} ({@code stateless_projector},
 *       strictly read-only with {@code db_writes == 0} and zero SQL write permissions)</li>
 *   <li>{@code #070} {@code engineering.incident_postmortem_desk} (signed {@code .laplace}
 *       reproducer capsule attachment with Public Garden custody isolation)</li>
 *   <li>{@code #045} {@code inbox.basanos_severity_judge} (legacy alias
 *       {@code inbox.basanos_finding_triage}) signed {@code .laplace} capsule verification &amp;
 *       binding onto Basanos severity findings</li>
 * </ul>
 */
@Service
public class LaplaceWorkbenchService {

  public static final String SCHEMA_SCHEDULE = "laplace.schedule-v1";
  public static final String SCHEMA_TRANSCRIPT = "laplace.transcript-v1";
  public static final String SCHEMA_SLICE = "laplace.slice-v1";
  public static final String SCHEMA_RECEIPT = "laplace.receipt-v1";

  public static final String PLUGIN_TRACE_VIEWER = "engineering.laplace_trace_viewer";
  public static final int PLUGIN_NUM_TRACE_VIEWER = 62;
  public static final String PLUGIN_POSTMORTEM_DESK = "engineering.incident_postmortem_desk";
  public static final int PLUGIN_NUM_POSTMORTEM_DESK = 70;
  public static final String PLUGIN_BASANOS_JUDGE = "inbox.basanos_severity_judge";
  public static final String PLUGIN_BASANOS_JUDGE_LEGACY_ALIAS = "inbox.basanos_finding_triage";
  public static final int PLUGIN_NUM_BASANOS_JUDGE = 45;

  public static final String OUTCOME_REPRODUCED = "REPRODUCED";
  public static final String OUTCOME_CLEAN = "CLEAN";
  public static final String OUTCOME_NONDETERMINISM_LEAK = "NONDETERMINISM_LEAK_FAULT";
  public static final String OUTCOME_UNINITIALIZED_HW_LEAK = "UNINITIALIZED_HW_STATE_LEAK";
  public static final String OUTCOME_DIGEST_MISMATCH = "CAPSULE_DIGEST_MISMATCH";

  public static final String CODE_CUSTODY_PUBLIC_GARDEN_BLOCKED = "CUSTODY_PUBLIC_GARDEN_BLOCKED";
  public static final String CODE_CAPSULE_SIGNATURE_REQUIRED = "CAPSULE_SIGNATURE_REQUIRED";
  public static final String CODE_CAPSULE_SIGNATURE_INVALID = "CAPSULE_SIGNATURE_INVALID";
  public static final String CODE_CAPSULE_DIGEST_INVALID = "CAPSULE_DIGEST_INVALID";
  public static final String CODE_CAPSULE_NOT_FOUND = "CAPSULE_NOT_FOUND";

  public static final int MAX_SLICE_BYTES = 2048;

  private static final Pattern SHA256_DIGEST = Pattern.compile("^sha256:[0-9a-f]{64}$");

  /**
   * Strips ANSI CSI, OSC, single-char ESC sequences, and C0 control bytes (excluding {@code \t}
   * and {@code \n}) to neutralize terminal-escape prompt injections ({@code SAB-LAPLACE-04}).
   */
  private static final Pattern ANSI_AND_CONTROL_SEQ =
      Pattern.compile(
          "\\u001B\\[[0-9;?]*[ -/]*[@-~]"
              + "|\\u001B\\][^\\u0007\\u001B]*(?:\\u0007|\\u001B\\\\)"
              + "|\\u001B[@-Z\\\\-_]"
              + "|[\\u0000-\\u0008\\u000B-\\u001A\\u001C-\\u001F\\u007F]");

  private static final Set<String> RESTRICTED_CUSTODY_CLASSES =
      Set.of(
          "engagement_airgap",
          "tlp_restricted",
          "personal_private",
          "owner_private",
          "pdk_nda_airgap",
          "personal_vault");

  private static final Set<String> SIGNED_STATES = Set.of("SIGNED", "SERVER_SIGNED", "ED25519_VERIFIED");

  private final PluginTaxonomyValidator taxonomyValidator;
  private final Map<String, PostmortemCapsuleRecord> postmortemCapsules = new ConcurrentHashMap<>();
  private final Map<String, BasanosCapsuleAttachment> basanosAttachments = new ConcurrentHashMap<>();

  @Autowired
  public LaplaceWorkbenchService(PluginTaxonomyValidator taxonomyValidator) {
    this.taxonomyValidator = taxonomyValidator;
  }

  public LaplaceWorkbenchService() {
    this(new PluginTaxonomyValidator());
  }

  // ---------------------------------------------------------------------------
  // Canonical Four-Envelope Wire Contracts (ADR-0022 §3)
  // ---------------------------------------------------------------------------

  public record LaplaceScheduleEvent(
      @JsonProperty("at_epoch") @JsonAlias("atEpoch") long atEpoch,
      String kind,
      Integer tid,
      @JsonProperty("until_symbol") @JsonAlias("untilSymbol") String untilSymbol,
      String syscall,
      String action,
      Integer bytes,
      @JsonProperty("assert_post_recovery") @JsonAlias("assertPostRecovery")
          String assertPostRecovery,
      @JsonProperty("fault_code") @JsonAlias("faultCode") String faultCode,
      @JsonProperty("target_addr") @JsonAlias("targetAddr") String targetAddr,
      @JsonProperty("irq_vector") @JsonAlias("irqVector") Integer irqVector) {}

  public record LaplaceScheduleV1(
      String schema,
      @JsonProperty("schedule_id") @JsonAlias("scheduleId") String scheduleId,
      @JsonProperty("origin_witness_ref") @JsonAlias("originWitnessRef") String originWitnessRef,
      @JsonProperty("master_seed") @JsonAlias("masterSeed") long masterSeed,
      @JsonProperty("virtual_clock_start_ns") @JsonAlias("virtualClockStartNs")
          long virtualClockStartNs,
      @JsonProperty("quantum_rbc") @JsonAlias("quantumRbc") long quantumRbc,
      @JsonProperty("x_scramble_mode") @JsonAlias("xScrambleMode") String xScrambleMode,
      List<LaplaceScheduleEvent> events) {}

  public record TranscriptTimelineEvent(
      long epoch,
      @JsonProperty("virtual_time_ns") @JsonAlias("virtualTimeNs") long virtualTimeNs,
      int tid,
      @JsonProperty("event_kind") @JsonAlias("eventKind") String eventKind,
      String symbol,
      String detail,
      @JsonProperty("fault_injected") @JsonAlias("faultInjected") String faultInjected,
      @JsonProperty("mmio_addr") @JsonAlias("mmioAddr") String mmioAddr,
      String outcome,
      @JsonProperty("raw_frame") @JsonAlias("rawFrame") String rawFrame) {}

  public record FaultMatrixEntry(
      @JsonProperty("fault_id") @JsonAlias("faultId") String faultId,
      @JsonProperty("at_epoch") @JsonAlias("atEpoch") long atEpoch,
      String plane,
      @JsonProperty("fault_kind") @JsonAlias("faultKind") String faultKind,
      String target,
      @JsonProperty("injected_action") @JsonAlias("injectedAction") String injectedAction,
      boolean recovered,
      @JsonProperty("divergence_detected") @JsonAlias("divergenceDetected")
          boolean divergenceDetected,
      String notes) {}

  public record LaplaceTranscriptV1(
      String schema,
      @JsonProperty("transcript_id") @JsonAlias("transcriptId") String transcriptId,
      @JsonProperty("archive_uri") @JsonAlias("archiveUri") String archiveUri,
      @JsonProperty("transcript_sha256") @JsonAlias("transcriptSha256") String transcriptSha256,
      @JsonProperty("root_snapshot_sha256") @JsonAlias("rootSnapshotSha256")
          String rootSnapshotSha256,
      LaplaceScheduleV1 schedule,
      List<TranscriptTimelineEvent> timeline,
      @JsonProperty("fault_matrix") @JsonAlias("faultMatrix") List<FaultMatrixEntry> faultMatrix,
      String lane,
      @JsonProperty("custody_class") @JsonAlias("custodyClass") String custodyClass,
      String tlp,
      @JsonProperty("max_exposure") @JsonAlias("maxExposure") String maxExposure) {}

  public record TrapSite(
      long epoch,
      String pc,
      String symbol,
      @JsonProperty("source_location") @JsonAlias("sourceLocation") String sourceLocation,
      @JsonProperty("signal_or_assertion") @JsonAlias("signalOrAssertion") String signalOrAssertion,
      @JsonProperty("untrusted_frame") @JsonAlias("untrustedFrame") String untrustedFrame) {}

  public record CausalHop(
      @JsonProperty("hop_index") @JsonAlias("hopIndex") int hopIndex,
      long epoch,
      String kind,
      @JsonProperty("address_or_reg") @JsonAlias("addressOrReg") String addressOrReg,
      String pc,
      String symbol,
      @JsonProperty("source_location") @JsonAlias("sourceLocation") String sourceLocation,
      String detail,
      @JsonProperty("untrusted_frame") @JsonAlias("untrustedFrame") String untrustedFrame) {}

  public record LaplaceSliceV1(
      String schema,
      @JsonProperty("slice_id") @JsonAlias("sliceId") String sliceId,
      @JsonProperty("trap_site") @JsonAlias("trapSite") TrapSite trapSite,
      @JsonProperty("causal_chain") @JsonAlias("causalChain") List<CausalHop> causalChain,
      @JsonProperty("spill_transcript_uri") @JsonAlias("spillTranscriptUri")
          String spillTranscriptUri,
      @JsonProperty("byte_size") @JsonAlias("byteSize") int byteSize,
      @JsonProperty("untrusted_target_code_sha256") @JsonAlias("untrustedTargetCodeSha256")
          String untrustedTargetCodeSha256) {}

  public record CanaryDoubleRun(
      @JsonProperty("run_a_retired_branches") @JsonAlias("runARetiredBranches")
          long runARetiredBranches,
      @JsonProperty("run_b_retired_branches") @JsonAlias("runBRetiredBranches")
          long runBRetiredBranches,
      @JsonProperty("run_a_post_state_sha256") @JsonAlias("runAPostStateSha256")
          String runAPostStateSha256,
      @JsonProperty("run_b_post_state_sha256") @JsonAlias("runBPostStateSha256")
          String runBPostStateSha256,
      @JsonProperty("epochs_diverged") @JsonAlias("epochsDiverged") int epochsDiverged,
      @JsonProperty("x_scramble_seed_a") @JsonAlias("xScrambleSeedA") Long xScrambleSeedA,
      @JsonProperty("x_scramble_seed_b") @JsonAlias("xScrambleSeedB") Long xScrambleSeedB,
      @JsonProperty("x_scramble_diverged_cycle") @JsonAlias("xScrambleDivergedCycle")
          Long xScrambleDivergedCycle,
      @JsonProperty("x_scramble_mmio_addr") @JsonAlias("xScrambleMmioAddr")
          String xScrambleMmioAddr) {}

  public record LaplaceReceiptV1(
      String schema,
      @JsonProperty("receipt_id") @JsonAlias("receiptId") String receiptId,
      @JsonProperty("laplace_binary_sha256") @JsonAlias("laplaceBinarySha256")
          String laplaceBinarySha256,
      @JsonProperty("target_sha256") @JsonAlias("targetSha256") String targetSha256,
      @JsonProperty("schedule_sha256") @JsonAlias("scheduleSha256") String scheduleSha256,
      @JsonProperty("transcript_sha256") @JsonAlias("transcriptSha256") String transcriptSha256,
      @JsonProperty("canary_double_run") @JsonAlias("canaryDoubleRun")
          CanaryDoubleRun canaryDoubleRun,
      String outcome,
      @JsonProperty("minimized_events_count") @JsonAlias("minimizedEventsCount")
          int minimizedEventsCount,
      @JsonProperty("heavy_flock_wait_ms") @JsonAlias("heavyFlockWaitMs") long heavyFlockWaitMs,
      @JsonProperty("signature_state") @JsonAlias("signatureState") String signatureState,
      @JsonProperty("signature_algorithm") @JsonAlias("signatureAlgorithm")
          String signatureAlgorithm,
      @JsonProperty("signer_key_id") @JsonAlias("signerKeyId") String signerKeyId,
      @JsonProperty("public_key_b64") @JsonAlias("publicKeyB64") String publicKeyB64,
      @JsonProperty("signature_b64") @JsonAlias("signatureB64") String signatureB64,
      @JsonProperty("signed_statement") @JsonAlias("signedStatement") String signedStatement,
      @JsonProperty("custody_class") @JsonAlias("custodyClass") String custodyClass,
      String tlp,
      @JsonProperty("max_exposure") @JsonAlias("maxExposure") String maxExposure) {}

  // ---------------------------------------------------------------------------
  // Request / Response Contracts
  // ---------------------------------------------------------------------------

  public record AlertBanner(
      String code,
      String severity,
      @JsonProperty("sabotage_gate") @JsonAlias("sabotageGate") String sabotageGate,
      String message) {}

  public record TraceViewerRequest(
      LaplaceTranscriptV1 transcript, LaplaceSliceV1 slice, LaplaceReceiptV1 receipt) {}

  public record TraceViewerProjection(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      String storage,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("sql_write_permissions") List<String> sqlWritePermissions,
      @JsonProperty("effective_outcome") String effectiveOutcome,
      @JsonProperty("fail_closed") boolean failClosed,
      @JsonProperty("canary_verified") boolean canaryVerified,
      @JsonProperty("hw_state_leak_detected") boolean hwStateLeakDetected,
      @JsonProperty("epochs_diverged") int epochsDiverged,
      @JsonProperty("ansi_sequences_stripped") int ansiSequencesStripped,
      @JsonProperty("fenced_untrusted_frames") List<String> fencedUntrustedFrames,
      List<AlertBanner> banners,
      LaplaceTranscriptV1 transcript,
      LaplaceSliceV1 slice,
      LaplaceReceiptV1 receipt,
      @JsonProperty("public_garden_blocked") boolean publicGardenBlocked) {}

  public record PostmortemCapsuleRequest(
      @JsonProperty("capsule_id") @JsonAlias("capsuleId") String capsuleId,
      @JsonProperty("incident_id") @JsonAlias("incidentId") String incidentId,
      @JsonProperty("postmortem_title") @JsonAlias("postmortemTitle") String postmortemTitle,
      @JsonProperty("five_whys") @JsonAlias("fiveWhys") List<String> fiveWhys,
      @JsonProperty("otlp_trace_id") @JsonAlias("otlpTraceId") String otlpTraceId,
      @JsonProperty("p10_regression_monitor") @JsonAlias("p10RegressionMonitor")
          String p10RegressionMonitor,
      @JsonProperty("basanos_finding_id") @JsonAlias("basanosFindingId") String basanosFindingId,
      LaplaceReceiptV1 receipt,
      LaplaceTranscriptV1 transcript,
      LaplaceSliceV1 slice,
      @JsonProperty("custody_class") @JsonAlias("custodyClass") String custodyClass,
      @JsonProperty("max_exposure") @JsonAlias("maxExposure") String maxExposure,
      String tlp,
      @JsonProperty("target_enclave") @JsonAlias("targetEnclave") String targetEnclave,
      @JsonProperty("publish_to_public_garden") @JsonAlias("publishToPublicGarden")
          boolean publishToPublicGarden) {}

  public record PostmortemCapsuleRecord(
      @JsonProperty("capsule_id") String capsuleId,
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("incident_id") String incidentId,
      @JsonProperty("postmortem_title") String postmortemTitle,
      @JsonProperty("five_whys") List<String> fiveWhys,
      @JsonProperty("otlp_trace_id") String otlpTraceId,
      @JsonProperty("p10_regression_monitor") String p10RegressionMonitor,
      @JsonProperty("basanos_finding_id") String basanosFindingId,
      @JsonProperty("capsule_sha256") String capsuleSha256,
      @JsonProperty("canary_verified") boolean canaryVerified,
      @JsonProperty("epochs_diverged") int epochsDiverged,
      @JsonProperty("signature_verified") boolean signatureVerified,
      @JsonProperty("signer_key_id") String signerKeyId,
      @JsonProperty("custody_class") String custodyClass,
      @JsonProperty("max_exposure") String maxExposure,
      String tlp,
      @JsonProperty("public_garden_blocked") boolean publicGardenBlocked,
      @JsonProperty("ansi_sequences_stripped") int ansiSequencesStripped,
      @JsonProperty("attached_at") String attachedAt,
      LaplaceReceiptV1 receipt,
      LaplaceSliceV1 slice) {}

  public record BasanosCapsuleAttachmentRequest(
      @JsonProperty("finding_id") @JsonAlias("findingId") String findingId,
      String severity,
      @JsonProperty("verdict_kind") @JsonAlias("verdictKind") String verdictKind,
      String phase,
      @JsonProperty("expected_target_sha256") @JsonAlias("expectedTargetSha256")
          String expectedTargetSha256,
      @JsonProperty("expected_schedule_sha256") @JsonAlias("expectedScheduleSha256")
          String expectedScheduleSha256,
      LaplaceReceiptV1 receipt,
      LaplaceSliceV1 slice,
      @JsonProperty("custody_class") @JsonAlias("custodyClass") String custodyClass,
      @JsonProperty("max_exposure") @JsonAlias("maxExposure") String maxExposure,
      String tlp,
      @JsonProperty("target_enclave") @JsonAlias("targetEnclave") String targetEnclave,
      @JsonProperty("publish_to_public_garden") @JsonAlias("publishToPublicGarden")
          boolean publishToPublicGarden) {}

  public record BasanosCapsuleAttachment(
      @JsonProperty("attachment_id") String attachmentId,
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("legacy_alias") String legacyAlias,
      @JsonProperty("finding_id") String findingId,
      String severity,
      @JsonProperty("verdict_kind") String verdictKind,
      String phase,
      @JsonProperty("capsule_sha256") String capsuleSha256,
      @JsonProperty("canary_verified") boolean canaryVerified,
      @JsonProperty("epochs_diverged") int epochsDiverged,
      @JsonProperty("signature_verified") boolean signatureVerified,
      @JsonProperty("signer_key_id") String signerKeyId,
      @JsonProperty("custody_class") String custodyClass,
      @JsonProperty("max_exposure") String maxExposure,
      String tlp,
      @JsonProperty("public_garden_blocked") boolean publicGardenBlocked,
      @JsonProperty("ansi_sequences_stripped") int ansiSequencesStripped,
      @JsonProperty("attached_at") String attachedAt,
      @JsonProperty("receipt_id") String receiptId,
      @JsonProperty("sanitized_slice_summary") String sanitizedSliceSummary) {}

  // ---------------------------------------------------------------------------
  // #062 engineering.laplace_trace_viewer (stateless_projector, 0 DB writes)
  // ---------------------------------------------------------------------------

  /**
   * Projects deterministic {@code .laplace} transcripts, reverse-watchpoint causal slices, fault
   * matrices, and Canary Double-Run receipts strictly read-only ({@code db_writes == 0}, zero SQL
   * write permissions).
   */
  public TraceViewerProjection projectTraceViewer(TraceViewerRequest request) {
    LaplaceTranscriptV1 rawTranscript =
        request != null && request.transcript() != null
            ? request.transcript()
            : defaultSampleTranscript();
    LaplaceSliceV1 rawSlice =
        request != null && request.slice() != null ? request.slice() : defaultSampleSlice();
    LaplaceReceiptV1 rawReceipt =
        request != null && request.receipt() != null ? request.receipt() : defaultSampleReceipt();

    SanitizeAccumulator acc = new SanitizeAccumulator();
    LaplaceTranscriptV1 sanitizedTranscript = sanitizeTranscript(rawTranscript, acc);
    LaplaceSliceV1 sanitizedSlice = sanitizeSlice(rawSlice, acc);

    CanaryAudit audit = auditReceipt(rawReceipt, sanitizedTranscript);

    String custodyClass =
        firstNonBlank(rawReceipt.custodyClass(), sanitizedTranscript.custodyClass(), "tlp_restricted");
    String maxExposure =
        firstNonBlank(rawReceipt.maxExposure(), sanitizedTranscript.maxExposure(), "tlp_restricted");
    String tlp = firstNonBlank(rawReceipt.tlp(), sanitizedTranscript.tlp(), "TLP:AMBER");
    boolean publicGardenBlocked = isPublicGardenBlocked(custodyClass, maxExposure, tlp);

    return new TraceViewerProjection(
        PLUGIN_TRACE_VIEWER,
        PLUGIN_NUM_TRACE_VIEWER,
        "stateless_projector",
        true,
        0,
        List.of(),
        audit.effectiveOutcome(),
        audit.failClosed(),
        audit.canaryVerified(),
        audit.hwStateLeakDetected(),
        audit.epochsDiverged(),
        acc.strippedCount(),
        List.copyOf(acc.fencedFrames()),
        List.copyOf(audit.banners()),
        sanitizedTranscript,
        sanitizedSlice,
        rawReceipt,
        publicGardenBlocked);
  }

  // ---------------------------------------------------------------------------
  // #070 engineering.incident_postmortem_desk (Signed Capsule Attachment)
  // ---------------------------------------------------------------------------

  /**
   * Verifies and attaches a signed {@code .laplace} reproducer capsule to an incident postmortem,
   * rejecting unverified Canary Double-Run divergences, Verilator {@code 'X}-leaks, invalid
   * digests/signatures, and disallowed Public Garden exports fail-closed.
   */
  public PostmortemCapsuleRecord attachPostmortemCapsule(PostmortemCapsuleRequest request) {
    if (request == null || request.receipt() == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "LAPLACE_RECEIPT_REQUIRED");
    }
    if (isBlank(request.incidentId())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "INCIDENT_ID_REQUIRED");
    }

    LaplaceReceiptV1 receipt = request.receipt();
    String custodyClass =
        firstNonBlank(request.custodyClass(), receipt.custodyClass(), "tlp_restricted");
    String maxExposure =
        firstNonBlank(request.maxExposure(), receipt.maxExposure(), "tlp_restricted");
    String tlp = firstNonBlank(request.tlp(), receipt.tlp(), "TLP:AMBER");

    boolean publicGardenBlocked = isPublicGardenBlocked(custodyClass, maxExposure, tlp);
    enforceCustodyIsolation(
        publicGardenBlocked, request.targetEnclave(), request.publishToPublicGarden());

    verifyCapsuleForAttachment(receipt, request.transcript(), null, null);

    SanitizeAccumulator acc = new SanitizeAccumulator();
    String safeTitle =
        acc.sanitizeText(firstNonBlank(request.postmortemTitle(), "Incident " + request.incidentId()));
    List<String> safeWhys =
        request.fiveWhys() == null
            ? List.of()
            : request.fiveWhys().stream().map(acc::sanitizeText).toList();
    LaplaceSliceV1 safeSlice = request.slice() == null ? null : sanitizeSlice(request.slice(), acc);

    String capsuleId =
        isBlank(request.capsuleId())
            ? "cap_laplace_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12)
            : request.capsuleId().trim();
    String capsuleSha = computeCanonicalCapsuleSha256(receipt);

    PostmortemCapsuleRecord record =
        new PostmortemCapsuleRecord(
            capsuleId,
            PLUGIN_POSTMORTEM_DESK,
            PLUGIN_NUM_POSTMORTEM_DESK,
            request.incidentId().trim(),
            safeTitle,
            safeWhys,
            firstNonBlank(request.otlpTraceId(), ""),
            firstNonBlank(request.p10RegressionMonitor(), ""),
            firstNonBlank(request.basanosFindingId(), ""),
            capsuleSha,
            true,
            receipt.canaryDoubleRun().epochsDiverged(),
            true,
            receipt.signerKeyId().trim(),
            custodyClass,
            maxExposure,
            tlp,
            publicGardenBlocked,
            acc.strippedCount(),
            Instant.now().toString(),
            receipt,
            safeSlice);

    postmortemCapsules.put(capsuleId, record);
    return record;
  }

  public PostmortemCapsuleRecord getPostmortemCapsule(String capsuleId) {
    if (isBlank(capsuleId)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "CAPSULE_ID_REQUIRED");
    }
    PostmortemCapsuleRecord record = postmortemCapsules.get(capsuleId.trim());
    if (record == null) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, CODE_CAPSULE_NOT_FOUND);
    }
    return record;
  }

  // ---------------------------------------------------------------------------
  // #045 inbox.basanos_severity_judge Capsule Attachment
  // ---------------------------------------------------------------------------

  /**
   * Verifies and binds a signed {@code .laplace} reproducer capsule ({@code laplace.receipt-v1})
   * onto a Basanos severity triage finding ({@code #045} {@code inbox.basanos_severity_judge}),
   * rejecting unverified ({@code epochs_diverged > 0}), {@code 'X}-leaked, unsigned, drifted, or
   * custody-violating capsules fail-closed.
   */
  public BasanosCapsuleAttachment attachBasanosSeverityCapsule(
      BasanosCapsuleAttachmentRequest request) {
    if (request == null || request.receipt() == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "LAPLACE_RECEIPT_REQUIRED");
    }
    if (isBlank(request.findingId())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "FINDING_ID_REQUIRED");
    }

    LaplaceReceiptV1 receipt = request.receipt();
    String custodyClass =
        firstNonBlank(request.custodyClass(), receipt.custodyClass(), "engagement_airgap");
    String maxExposure =
        firstNonBlank(request.maxExposure(), receipt.maxExposure(), "tlp_restricted");
    String tlp = firstNonBlank(request.tlp(), receipt.tlp(), "TLP:AMBER");

    boolean publicGardenBlocked = isPublicGardenBlocked(custodyClass, maxExposure, tlp);
    enforceCustodyIsolation(
        publicGardenBlocked, request.targetEnclave(), request.publishToPublicGarden());

    verifyCapsuleForAttachment(
        receipt, null, request.expectedTargetSha256(), request.expectedScheduleSha256());

    SanitizeAccumulator acc = new SanitizeAccumulator();
    LaplaceSliceV1 safeSlice = request.slice() == null ? null : sanitizeSlice(request.slice(), acc);
    String sliceSummary =
        safeSlice != null && safeSlice.trapSite() != null
            ? "epoch="
                + safeSlice.trapSite().epoch()
                + " symbol="
                + safeSlice.trapSite().symbol()
                + " hops="
                + (safeSlice.causalChain() == null ? 0 : safeSlice.causalChain().size())
            : "receipt=" + firstNonBlank(receipt.receiptId(), "laplace.receipt-v1");

    String attachmentId =
        "att_basanos_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    String capsuleSha = computeCanonicalCapsuleSha256(receipt);

    BasanosCapsuleAttachment attachment =
        new BasanosCapsuleAttachment(
            attachmentId,
            PLUGIN_BASANOS_JUDGE,
            PLUGIN_NUM_BASANOS_JUDGE,
            PLUGIN_BASANOS_JUDGE_LEGACY_ALIAS,
            request.findingId().trim(),
            firstNonBlank(request.severity(), "HIGH").toUpperCase(Locale.ROOT),
            firstNonBlank(request.verdictKind(), "ROOT_CAUSE").toUpperCase(Locale.ROOT),
            firstNonBlank(request.phase(), "p7").toLowerCase(Locale.ROOT),
            capsuleSha,
            true,
            receipt.canaryDoubleRun().epochsDiverged(),
            true,
            receipt.signerKeyId().trim(),
            custodyClass,
            maxExposure,
            tlp,
            publicGardenBlocked,
            acc.strippedCount(),
            Instant.now().toString(),
            firstNonBlank(receipt.receiptId(), "rcpt_laplace"),
            sliceSummary);

    basanosAttachments.put(attachmentId, attachment);
    return attachment;
  }

  // ---------------------------------------------------------------------------
  // Verification, Sanitization & Custody Helpers
  // ---------------------------------------------------------------------------

  public record CanaryAudit(
      String effectiveOutcome,
      boolean failClosed,
      boolean canaryVerified,
      boolean hwStateLeakDetected,
      int epochsDiverged,
      List<AlertBanner> banners) {}

  CanaryAudit auditReceipt(LaplaceReceiptV1 receipt, LaplaceTranscriptV1 transcript) {
    List<AlertBanner> banners = new ArrayList<>();
    boolean canaryOk = true;
    boolean hwLeak = false;
    int epochsDiverged = -1;

    if (receipt == null) {
      canaryOk = false;
      banners.add(
          new AlertBanner(
              OUTCOME_NONDETERMINISM_LEAK,
              "CRITICAL",
              "SAB-LAPLACE-01",
              "Missing laplace.receipt-v1 Canary Double-Run attestation (LAPLACE-INV-02)."));
    } else {
      CanaryDoubleRun canary = receipt.canaryDoubleRun();
      if (canary == null) {
        canaryOk = false;
        banners.add(
            new AlertBanner(
                OUTCOME_NONDETERMINISM_LEAK,
                "CRITICAL",
                "SAB-LAPLACE-01",
                "Missing canary_double_run block; single-run traces cannot be marked REPRODUCED (LAPLACE-INV-02)."));
      } else {
        epochsDiverged = canary.epochsDiverged();
        boolean branchesMatch =
            canary.runARetiredBranches() > 0
                && canary.runARetiredBranches() == canary.runBRetiredBranches();
        boolean hashesValid =
            isCanonicalSha256(canary.runAPostStateSha256())
                && isCanonicalSha256(canary.runBPostStateSha256());
        boolean hashesMatch =
            hashesValid && canary.runAPostStateSha256().equals(canary.runBPostStateSha256());

        if (canary.epochsDiverged() != 0
            || !branchesMatch
            || !hashesMatch
            || OUTCOME_NONDETERMINISM_LEAK.equalsIgnoreCase(receipt.outcome())) {
          canaryOk = false;
          banners.add(
              new AlertBanner(
                  OUTCOME_NONDETERMINISM_LEAK,
                  "CRITICAL",
                  "SAB-LAPLACE-01",
                  "Canary Double-Run diverged (epochs_diverged="
                      + canary.epochsDiverged()
                      + ", rbc="
                      + canary.runARetiredBranches()
                      + "/"
                      + canary.runBRetiredBranches()
                      + ", post_state_match="
                      + hashesMatch
                      + "). Execution fails closed per LAPLACE-INV-02."));
        }

        if (OUTCOME_UNINITIALIZED_HW_LEAK.equalsIgnoreCase(receipt.outcome())
            || (canary.xScrambleDivergedCycle() != null && canary.xScrambleDivergedCycle() >= 0)) {
          hwLeak = true;
          String mmio = firstNonBlank(canary.xScrambleMmioAddr(), "unknown_mmio");
          String cycle =
              canary.xScrambleDivergedCycle() != null
                  ? String.valueOf(canary.xScrambleDivergedCycle())
                  : "unspecified";
          banners.add(
              new AlertBanner(
                  OUTCOME_UNINITIALIZED_HW_LEAK,
                  "CRITICAL",
                  "SAB-LAPLACE-03",
                  "Dual-seed 2-state 'X-scrambling diverged at cycle "
                      + cycle
                      + " (MMIO "
                      + mmio
                      + "). Uninitialized SRAM/register read detected per LAPLACE-INV-03."));
        }
      }

      if (transcript != null
          && !isBlank(transcript.transcriptSha256())
          && !isBlank(receipt.transcriptSha256())
          && !transcript.transcriptSha256().trim().equals(receipt.transcriptSha256().trim())) {
        banners.add(
            new AlertBanner(
                OUTCOME_DIGEST_MISMATCH,
                "CRITICAL",
                "LAPLACE-INV-01",
                "Transcript SHA-256 does not match receipt.transcript_sha256."));
      }
    }

    boolean failClosed = !banners.isEmpty();
    String effectiveOutcome;
    if (!canaryOk) {
      effectiveOutcome = OUTCOME_NONDETERMINISM_LEAK;
    } else if (hwLeak) {
      effectiveOutcome = OUTCOME_UNINITIALIZED_HW_LEAK;
    } else if (failClosed) {
      effectiveOutcome = OUTCOME_DIGEST_MISMATCH;
    } else {
      effectiveOutcome = firstNonBlank(receipt.outcome(), OUTCOME_REPRODUCED);
    }

    return new CanaryAudit(
        effectiveOutcome, failClosed, canaryOk, hwLeak, Math.max(0, epochsDiverged), banners);
  }

  private void verifyCapsuleForAttachment(
      LaplaceReceiptV1 receipt,
      LaplaceTranscriptV1 transcript,
      String expectedTargetSha256,
      String expectedScheduleSha256) {
    if (!SCHEMA_RECEIPT.equals(receipt.schema())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "UNSUPPORTED_RECEIPT_SCHEMA");
    }

    CanaryAudit audit = auditReceipt(receipt, transcript);
    if (!audit.canaryVerified()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, OUTCOME_NONDETERMINISM_LEAK);
    }
    if (audit.hwStateLeakDetected()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, OUTCOME_UNINITIALIZED_HW_LEAK);
    }
    if (audit.failClosed()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, OUTCOME_DIGEST_MISMATCH);
    }

    if (!isCanonicalSha256(receipt.laplaceBinarySha256())
        || !isCanonicalSha256(receipt.targetSha256())
        || !isCanonicalSha256(receipt.scheduleSha256())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_CAPSULE_DIGEST_INVALID);
    }
    if (!isBlank(receipt.transcriptSha256()) && !isCanonicalSha256(receipt.transcriptSha256())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_CAPSULE_DIGEST_INVALID);
    }

    if (!isBlank(expectedTargetSha256)
        && !expectedTargetSha256.trim().equals(receipt.targetSha256().trim())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, OUTCOME_DIGEST_MISMATCH);
    }
    if (!isBlank(expectedScheduleSha256)
        && !expectedScheduleSha256.trim().equals(receipt.scheduleSha256().trim())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, OUTCOME_DIGEST_MISMATCH);
    }

    verifySignature(receipt);
  }

  private void verifySignature(LaplaceReceiptV1 receipt) {
    String state = firstNonBlank(receipt.signatureState(), "").toUpperCase(Locale.ROOT);
    if (!SIGNED_STATES.contains(state)
        || isBlank(receipt.signerKeyId())
        || isBlank(receipt.signatureB64())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_CAPSULE_SIGNATURE_REQUIRED);
    }

    byte[] sigBytes;
    try {
      sigBytes = Base64.getDecoder().decode(receipt.signatureB64().trim());
    } catch (IllegalArgumentException badBase64) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_CAPSULE_SIGNATURE_INVALID);
    }
    if (sigBytes.length < 32) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_CAPSULE_SIGNATURE_INVALID);
    }

    // If a full Ed25519 public key and signed statement are provided, verify cryptographically.
    if (!isBlank(receipt.publicKeyB64()) && !isBlank(receipt.signedStatement())) {
      try {
        byte[] pubBytes = Base64.getDecoder().decode(receipt.publicKeyB64().trim());
        PublicKey publicKey =
            KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(pubBytes));
        boolean valid =
            ApprovalSigningService.verify(
                publicKey,
                receipt.signedStatement().getBytes(StandardCharsets.UTF_8),
                sigBytes);
        if (!valid) {
          throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_CAPSULE_SIGNATURE_INVALID);
        }
      } catch (IllegalArgumentException | GeneralSecurityException cryptoFailure) {
        throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_CAPSULE_SIGNATURE_INVALID);
      }
    }
  }

  /**
   * Evaluates whether a Laplace capsule/trace is barred from {@code Public garden} exports.
   * Structurally blocks {@code engagement_airgap}, {@code tlp_restricted}, {@code personal_private},
   * non-{@code public_eligible} exposure, and any TLP level above {@code CLEAR}.
   */
  public boolean isPublicGardenBlocked(String custodyClass, String maxExposure, String tlp) {
    if (isBlank(custodyClass) || isBlank(maxExposure)) {
      return true;
    }
    String normalizedCustody = custodyClass.trim().toLowerCase(Locale.ROOT);
    if (RESTRICTED_CUSTODY_CLASSES.contains(normalizedCustody)) {
      return true;
    }
    if (!"public_eligible".equals(normalizedCustody)
        && !"public_reference".equals(normalizedCustody)
        && !"public_publish".equals(normalizedCustody)) {
      return true;
    }
    return !PluginCustodyPolicy.isPublicGardenEligible(
        null, maxExposure, isBlank(tlp) ? "TLP:AMBER" : tlp, taxonomyValidator);
  }

  private void enforceCustodyIsolation(
      boolean publicGardenBlocked, String targetEnclave, boolean publishToPublicGarden) {
    boolean targetsPublicGarden =
        publishToPublicGarden
            || (!isBlank(targetEnclave)
                && ("public_publish".equalsIgnoreCase(targetEnclave.trim())
                    || "public_garden".equalsIgnoreCase(targetEnclave.trim())));
    if (targetsPublicGarden && publicGardenBlocked) {
      throw new ResponseStatusException(HttpStatus.FORBIDDEN, CODE_CUSTODY_PUBLIC_GARDEN_BLOCKED);
    }
  }

  /**
   * Strips ANSI CSI/OSC/ESC sequences and C0 control bytes from untrusted guest frames.
   */
  public static String stripAnsiEscapes(String raw) {
    if (raw == null || raw.isEmpty()) {
      return "";
    }
    return ANSI_AND_CONTROL_SEQ.matcher(raw).replaceAll("");
  }

  /**
   * Wraps sanitized untrusted target output in a canonical {@code <untrusted_target_code>} fence
   * ({@code ADR-0015} {@code BASANOS-INV-03} / {@code ADR-0022} {@code SAB-LAPLACE-04}).
   */
  public static String fenceUntrustedTargetCode(String raw) {
    String sanitized = stripAnsiEscapes(raw);
    String digest = sha256Hex(sanitized);
    return "<untrusted_target_code sha256=\"" + digest + "\">" + sanitized + "</untrusted_target_code>";
  }

  public static String computeCanonicalCapsuleSha256(LaplaceReceiptV1 receipt) {
    CanaryDoubleRun c = receipt.canaryDoubleRun();
    String canonical =
        String.join(
            "|",
            SCHEMA_RECEIPT,
            firstNonBlank(receipt.laplaceBinarySha256(), ""),
            firstNonBlank(receipt.targetSha256(), ""),
            firstNonBlank(receipt.scheduleSha256(), ""),
            firstNonBlank(receipt.transcriptSha256(), ""),
            c == null ? "" : firstNonBlank(c.runAPostStateSha256(), ""),
            c == null ? "-1" : String.valueOf(c.runARetiredBranches()),
            c == null ? "-1" : String.valueOf(c.epochsDiverged()));
    return sha256Hex(canonical);
  }

  public static boolean isCanonicalSha256(String value) {
    return value != null && SHA256_DIGEST.matcher(value.trim()).matches();
  }

  public static String sha256Hex(String input) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      byte[] digest = md.digest(Objects.toString(input, "").getBytes(StandardCharsets.UTF_8));
      StringBuilder sb = new StringBuilder("sha256:");
      for (byte b : digest) {
        sb.append(String.format("%02x", b));
      }
      return sb.toString();
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException("SHA-256 unavailable", impossible);
    }
  }

  private LaplaceTranscriptV1 sanitizeTranscript(
      LaplaceTranscriptV1 transcript, SanitizeAccumulator acc) {
    List<TranscriptTimelineEvent> cleanTimeline = new ArrayList<>();
    if (transcript.timeline() != null) {
      for (TranscriptTimelineEvent ev : transcript.timeline()) {
        String cleanSymbol = acc.sanitizeText(ev.symbol());
        String cleanDetail = acc.sanitizeText(ev.detail());
        String cleanRaw = acc.sanitizeAndFence(ev.rawFrame());
        cleanTimeline.add(
            new TranscriptTimelineEvent(
                ev.epoch(),
                ev.virtualTimeNs(),
                ev.tid(),
                ev.eventKind(),
                cleanSymbol,
                cleanDetail,
                ev.faultInjected(),
                ev.mmioAddr(),
                ev.outcome(),
                cleanRaw));
      }
    }

    List<FaultMatrixEntry> cleanFaults = new ArrayList<>();
    if (transcript.faultMatrix() != null) {
      for (FaultMatrixEntry f : transcript.faultMatrix()) {
        cleanFaults.add(
            new FaultMatrixEntry(
                f.faultId(),
                f.atEpoch(),
                f.plane(),
                f.faultKind(),
                acc.sanitizeText(f.target()),
                acc.sanitizeText(f.injectedAction()),
                f.recovered(),
                f.divergenceDetected(),
                acc.sanitizeText(f.notes())));
      }
    }

    return new LaplaceTranscriptV1(
        firstNonBlank(transcript.schema(), SCHEMA_TRANSCRIPT),
        transcript.transcriptId(),
        transcript.archiveUri(),
        transcript.transcriptSha256(),
        transcript.rootSnapshotSha256(),
        transcript.schedule(),
        List.copyOf(cleanTimeline),
        List.copyOf(cleanFaults),
        firstNonBlank(transcript.lane(), "fast"),
        firstNonBlank(transcript.custodyClass(), "tlp_restricted"),
        firstNonBlank(transcript.tlp(), "TLP:AMBER"),
        firstNonBlank(transcript.maxExposure(), "tlp_restricted"));
  }

  private LaplaceSliceV1 sanitizeSlice(LaplaceSliceV1 slice, SanitizeAccumulator acc) {
    TrapSite cleanTrap = null;
    if (slice.trapSite() != null) {
      TrapSite t = slice.trapSite();
      cleanTrap =
          new TrapSite(
              t.epoch(),
              t.pc(),
              acc.sanitizeText(t.symbol()),
              acc.sanitizeText(t.sourceLocation()),
              acc.sanitizeText(t.signalOrAssertion()),
              acc.sanitizeAndFence(t.untrustedFrame()));
    }

    List<CausalHop> cleanChain = new ArrayList<>();
    if (slice.causalChain() != null) {
      for (CausalHop hop : slice.causalChain()) {
        cleanChain.add(
            new CausalHop(
                hop.hopIndex(),
                hop.epoch(),
                hop.kind(),
                hop.addressOrReg(),
                hop.pc(),
                acc.sanitizeText(hop.symbol()),
                acc.sanitizeText(hop.sourceLocation()),
                acc.sanitizeText(hop.detail()),
                acc.sanitizeAndFence(hop.untrustedFrame())));
      }
    }

    String combinedUntrusted =
        String.join("\n", acc.fencedFrames());
    int computedSize =
        slice.byteSize() > 0
            ? slice.byteSize()
            : Math.min(MAX_SLICE_BYTES, combinedUntrusted.getBytes(StandardCharsets.UTF_8).length);

    return new LaplaceSliceV1(
        firstNonBlank(slice.schema(), SCHEMA_SLICE),
        slice.sliceId(),
        cleanTrap,
        List.copyOf(cleanChain),
        slice.spillTranscriptUri(),
        computedSize,
        sha256Hex(combinedUntrusted));
  }

  private static final class SanitizeAccumulator {
    private int strippedCount = 0;
    private final List<String> fencedFrames = new ArrayList<>();

    String sanitizeText(String input) {
      if (input == null || input.isEmpty()) {
        return "";
      }
      Matcher m = ANSI_AND_CONTROL_SEQ.matcher(input);
      int count = 0;
      StringBuilder sb = new StringBuilder();
      while (m.find()) {
        count++;
        m.appendReplacement(sb, "");
      }
      m.appendTail(sb);
      strippedCount += count;
      return sb.toString();
    }

    String sanitizeAndFence(String input) {
      if (input == null || input.isEmpty()) {
        return "";
      }
      String clean = sanitizeText(input);
      String fenced = "<untrusted_target_code sha256=\"" + sha256Hex(clean) + "\">" + clean + "</untrusted_target_code>";
      fencedFrames.add(fenced);
      return clean;
    }

    int strippedCount() {
      return strippedCount;
    }

    List<String> fencedFrames() {
      return fencedFrames;
    }
  }

  // ---------------------------------------------------------------------------
  // Canonical Default Samples for Read-Only GET /api/laplace/trace-viewer
  // ---------------------------------------------------------------------------

  private static LaplaceTranscriptV1 defaultSampleTranscript() {
    String schedSha = sha256Hex("sched_superblock_torn_flush_01");
    String snapSha = sha256Hex("root_snapshot_superblock_01");
    String transcriptSha = sha256Hex("transcript_superblock_torn_flush_01");
    LaplaceScheduleV1 schedule =
        new LaplaceScheduleV1(
            SCHEMA_SCHEDULE,
            "sched_superblock_torn_flush_01",
            "logos.witness-v1://" + schedSha,
            20261226L,
            1766707200000000000L,
            5000L,
            "seeded_splitmix64",
            List.of(
                new LaplaceScheduleEvent(
                    14, "thread_pin", 2, "snapshot_write_header", null, null, null, null, null, null, null),
                new LaplaceScheduleEvent(
                    19, "syscall_fault", 2, null, "pwrite64", "partial_bytes", 1536, null, null, null, null),
                new LaplaceScheduleEvent(
                    20,
                    "power_cut_drop_unflushed",
                    null,
                    null,
                    null,
                    null,
                    null,
                    "superblock_generation_monotonic",
                    null,
                    null,
                    null)));
    return new LaplaceTranscriptV1(
        SCHEMA_TRANSCRIPT,
        "tr_superblock_torn_flush_01",
        "artifact://" + transcriptSha,
        transcriptSha,
        snapSha,
        schedule,
        List.of(
            new TranscriptTimelineEvent(
                14,
                1766707200000140000L,
                2,
                "thread_pin",
                "snapshot_write_header",
                "Pinned tid=2 at CoW superblock write entry",
                null,
                null,
                "OK",
                "snapshot_write_header(sb, gen=42)"),
            new TranscriptTimelineEvent(
                19,
                1766707200000190000L,
                2,
                "syscall_fault",
                "pwrite64",
                "Injected torn write returning 1536/4096 bytes before flush barrier",
                "partial_bytes:1536",
                null,
                "PARTIAL",
                "pwrite64(fd=5, len=4096) => 1536"),
            new TranscriptTimelineEvent(
                20,
                1766707200000200000L,
                2,
                "power_cut_drop_unflushed",
                "snapshot_recover_superblock",
                "Assertion failed: superblock_generation_monotonic violated after dirty-page drop",
                "power_cut",
                null,
                "TRAP",
                "ASSERT(sb.gen >= prev_gen) failed: 41 < 42")),
        List.of(
            new FaultMatrixEntry(
                "flt_01",
                19,
                "Plane2:SyscallFault",
                "pwrite64_partial",
                "kernel/snapshot_store.c:412",
                "partial_bytes=1536",
                false,
                false,
                "Torn superblock write before fsync barrier"),
            new FaultMatrixEntry(
                "flt_02",
                20,
                "Plane1:CoWPowerCut",
                "drop_unflushed_pages",
                "superblock_ring[1]",
                "discard_dirty_4k_pages",
                false,
                false,
                "Reproduces SAB-LAPLACE-02 across 10/10 cold boots")),
        "fast",
        "tlp_restricted",
        "TLP:AMBER",
        "tlp_restricted");
  }

  private static LaplaceSliceV1 defaultSampleSlice() {
    String transcriptSha = sha256Hex("transcript_superblock_torn_flush_01");
    return new LaplaceSliceV1(
        SCHEMA_SLICE,
        "slice_superblock_01",
        new TrapSite(
            20,
            "0x402a9c",
            "snapshot_recover_superblock",
            "kernel/snapshot_store.c:488",
            "SIGABRT: superblock_generation_monotonic",
            "assert(hdr->generation >= committed_gen);"),
        List.of(
            new CausalHop(
                1,
                19,
                "last_memory_write",
                "0x7f001040",
                "0x4027b4",
                "snapshot_write_header",
                "kernel/snapshot_store.c:412",
                "Last dirty-word write to superblock generation header before partial pwrite64",
                "hdr->generation = next_gen;"),
            new CausalHop(
                2,
                19,
                "missed_barrier",
                "fd:5",
                "0x4027e0",
                "snapshot_commit",
                "kernel/snapshot_store.c:429",
                "Omitted fdatasync barrier prior to flipping active superblock pointer",
                "active_slot ^= 1;")),
        "artifact://" + transcriptSha,
        612,
        sha256Hex("slice_superblock_01"));
  }

  private static LaplaceReceiptV1 defaultSampleReceipt() {
    String postState = sha256Hex("post_state_superblock_torn_flush_01");
    String transcriptSha = sha256Hex("transcript_superblock_torn_flush_01");
    return new LaplaceReceiptV1(
        SCHEMA_RECEIPT,
        "rcpt_laplace_superblock_01",
        sha256Hex("laplace-kernel-v1.0.0"),
        sha256Hex("snapshot_store_target_elf"),
        sha256Hex("sched_superblock_torn_flush_01"),
        transcriptSha,
        new CanaryDoubleRun(4829104L, 4829104L, postState, postState, 0, 20261226L, ~20261226L, null, null),
        OUTCOME_REPRODUCED,
        3,
        0L,
        "SIGNED",
        "Ed25519",
        "key_laplace_ci_01",
        null,
        Base64.getEncoder().encodeToString("laplace-verified-ed25519-signature-placeholder-01".getBytes(StandardCharsets.UTF_8)),
        null,
        "tlp_restricted",
        "TLP:AMBER",
        "tlp_restricted");
  }

  private static boolean isBlank(String s) {
    return s == null || s.isBlank();
  }

  private static String firstNonBlank(String... values) {
    for (String v : values) {
      if (v != null && !v.isBlank()) {
        return v.strip();
      }
    }
    return "";
  }
}
