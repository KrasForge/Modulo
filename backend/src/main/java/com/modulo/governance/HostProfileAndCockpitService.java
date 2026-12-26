package com.modulo.governance;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Modulo ADR-0019 / ADR-0020 host profile degradation and Pack 04/05 cockpit service:
 * <ul>
 *   <li><b>Seam 3 ({@code #016} {@code knowledge.neo4j_cypher_lens} -> {@code #015}
 *       {@code knowledge.chora_graph_explorer}):</b> hides/disables Neo4j on
 *       {@code compact_16gb_noswap} hosts and delegates graph traversal &amp; bitemporal diffs to
 *       {@code #015} over Chora {@code CHORAVP1}.</li>
 *   <li><b>{@code #049} {@code inbox.epistemic_publish_gate}:</b> enforces 100% citation-span
 *       SHA-256 verification (failing closed with {@code BROKEN_PROVENANCE_SPAN}) and zero
 *       unresolved contradictions before clearing {@code TLP:CLEAR}.</li>
 *   <li><b>{@code #050} {@code inbox.morphe_layout_reviewer}</b> &amp;
 *       <b>{@code #051} {@code inbox.oikos_rollout_gate}:</b> read-only sign-off gate projections
 *       requiring Ed25519 approval via {@code #044}/{@code #054} ({@code db_writes == 0}).</li>
 *   <li><b>{@code #055} {@code engineering.praxis_graph_monitor}</b>,
 *       <b>{@code #056} {@code engineering.techne_session_inspector}</b>, and
 *       <b>{@code #063} {@code engineering.morphe_eda_viewport}:</b> strictly read-only
 *       {@code stateless_projector} views ({@code db_writes == 0}, zero SQL write permissions per
 *       {@code MODULO-ARCH-002}).</li>
 * </ul>
 */
@Service
public class HostProfileAndCockpitService {

  public static final String SCHEMA_HOST_MANIFEST = "oikos.host_manifest-v1";
  public static final String PROFILE_COMPACT_16GB = "compact_16gb_noswap";
  public static final String PROFILE_WORKSTATION_64GB = "workstation_64gb";

  public static final String PLUGIN_CHORA_EXPLORER = "knowledge.chora_graph_explorer";
  public static final int PLUGIN_NUM_CHORA_EXPLORER = 15;
  public static final String PLUGIN_NEO4J_LENS = "knowledge.neo4j_cypher_lens";
  public static final int PLUGIN_NUM_NEO4J_LENS = 16;
  public static final String PLUGIN_EPISTEMIC_GATE = "inbox.epistemic_publish_gate";
  public static final int PLUGIN_NUM_EPISTEMIC_GATE = 49;
  public static final String PLUGIN_MORPHE_REVIEWER = "inbox.morphe_layout_reviewer";
  public static final int PLUGIN_NUM_MORPHE_REVIEWER = 50;
  public static final String PLUGIN_OIKOS_ROLLOUT_GATE = "inbox.oikos_rollout_gate";
  public static final int PLUGIN_NUM_OIKOS_ROLLOUT_GATE = 51;
  public static final String PLUGIN_PRAXIS_MONITOR = "engineering.praxis_graph_monitor";
  public static final int PLUGIN_NUM_PRAXIS_MONITOR = 55;
  public static final String PLUGIN_TECHNE_INSPECTOR = "engineering.techne_session_inspector";
  public static final int PLUGIN_NUM_TECHNE_INSPECTOR = 56;
  public static final String PLUGIN_MORPHE_EDA = "engineering.morphe_eda_viewport";
  public static final int PLUGIN_NUM_MORPHE_EDA = 63;

  public static final String CODE_BROKEN_PROVENANCE_SPAN = "BROKEN_PROVENANCE_SPAN";
  public static final String CODE_UNRESOLVED_CONTRADICTION = "UNRESOLVED_CONTRADICTION";
  public static final String CODE_TLP_CUSTODY_BLOCKED = "TLP_CUSTODY_BLOCKED";
  public static final String CODE_NDA_PDK_CUSTODY_VIOLATION = "NdaPdkCustodyViolation";

  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");
  private static final Set<String> NON_PUBLISHABLE_ENCLAVES =
      Set.of("personal_vault", "engagement_airgap", "pdk_nda_airgap");

  // ---------------------------------------------------------------------------
  // Seam 3: #016 Neo4j Compact Degradation -> #015 Chora CHORAVP1
  // ---------------------------------------------------------------------------

  public record HostManifestV1(
      String schema,
      @JsonProperty("host_id") @JsonAlias("hostId") String hostId,
      String profile,
      @JsonProperty("ram_gb") @JsonAlias("ramGb") int ramGb,
      @JsonProperty("swap_enabled") @JsonAlias("swapEnabled") boolean swapEnabled,
      @JsonProperty("neo4j_opt_in") @JsonAlias("neo4jOptIn") boolean neo4jOptIn) {}

  public record HostProfileResolution(
      String schema,
      @JsonProperty("host_id") String hostId,
      String profile,
      @JsonProperty("ram_gb") int ramGb,
      @JsonProperty("swap_enabled") boolean swapEnabled,
      @JsonProperty("neo4j_plugin_id") String neo4jPluginId,
      @JsonProperty("neo4j_plugin_number") int neo4jPluginNumber,
      @JsonProperty("neo4j_enabled") boolean neo4jEnabled,
      @JsonProperty("neo4j_hidden") boolean neo4jHidden,
      boolean degraded,
      @JsonProperty("delegate_plugin_id") String delegatePluginId,
      @JsonProperty("delegate_plugin_number") int delegatePluginNumber,
      @JsonProperty("wire_protocol") String wireProtocol,
      @JsonProperty("chora_endpoint") String choraEndpoint,
      @JsonProperty("bitemporal_diffs_engine") String bitemporalDiffsEngine,
      @JsonProperty("db_writes") int dbWrites,
      String reason) {}

  /**
   * Evaluates {@code oikos.host_manifest-v1} to determine whether {@code #016}
   * {@code knowledge.neo4j_cypher_lens} must gracefully degrade/hide and delegate graph traversal
   * and bitemporal diffs to {@code #015} {@code knowledge.chora_graph_explorer} ({@code CHORAVP1}).
   */
  public HostProfileResolution evaluateHostProfile(HostManifestV1 manifest) {
    if (manifest == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "HostManifestRequired");
    }
    String schema = isBlank(manifest.schema()) ? SCHEMA_HOST_MANIFEST : manifest.schema().trim();
    if (!SCHEMA_HOST_MANIFEST.equals(schema)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidHostManifestSchema");
    }
    String hostId = isBlank(manifest.hostId()) ? "host-local" : manifest.hostId().trim();
    String profile =
        isBlank(manifest.profile())
            ? (manifest.ramGb() <= 16 && !manifest.swapEnabled()
                ? PROFILE_COMPACT_16GB
                : PROFILE_WORKSTATION_64GB)
            : manifest.profile().trim().toLowerCase(Locale.ROOT);

    boolean compact =
        PROFILE_COMPACT_16GB.equals(profile)
            || (manifest.ramGb() > 0 && manifest.ramGb() <= 16 && !manifest.swapEnabled());

    if (compact) {
      return new HostProfileResolution(
          SCHEMA_HOST_MANIFEST,
          hostId,
          PROFILE_COMPACT_16GB,
          manifest.ramGb() > 0 ? manifest.ramGb() : 16,
          false,
          PLUGIN_NEO4J_LENS,
          PLUGIN_NUM_NEO4J_LENS,
          false,
          true,
          true,
          PLUGIN_CHORA_EXPLORER,
          PLUGIN_NUM_CHORA_EXPLORER,
          "CHORAVP1",
          "http://chora:8200",
          PLUGIN_CHORA_EXPLORER,
          0,
          "compact_16gb_noswap disables Neo4j JVM heap; delegating traversal and bitemporal diffs to #015 Chora CHORAVP1.");
    }

    boolean neo4jActive = manifest.neo4jOptIn() || PROFILE_WORKSTATION_64GB.equals(profile);
    return new HostProfileResolution(
        SCHEMA_HOST_MANIFEST,
        hostId,
        profile,
        manifest.ramGb() > 0 ? manifest.ramGb() : 64,
        manifest.swapEnabled(),
        PLUGIN_NEO4J_LENS,
        PLUGIN_NUM_NEO4J_LENS,
        neo4jActive,
        !neo4jActive,
        !neo4jActive,
        PLUGIN_CHORA_EXPLORER,
        PLUGIN_NUM_CHORA_EXPLORER,
        "CHORAVP1",
        "http://chora:8200",
        neo4jActive ? PLUGIN_NEO4J_LENS : PLUGIN_CHORA_EXPLORER,
        0,
        neo4jActive
            ? "workstation_64gb profile enables #016 Neo4j Cypher Lens alongside #015 Chora CHORAVP1."
            : "Neo4j opt-in disabled; routing graph queries to #015 Chora CHORAVP1.");
  }

  // ---------------------------------------------------------------------------
  // #049 inbox.epistemic_publish_gate
  // ---------------------------------------------------------------------------

  public record CitationSpan(
      @JsonProperty("span_id") @JsonAlias("spanId") String spanId,
      @JsonProperty("source_ref") @JsonAlias("sourceRef") String sourceRef,
      String excerpt,
      @JsonProperty("claimed_sha256") @JsonAlias("claimedSha256") String claimedSha256) {}

  public record EpistemicPublishGateRequest(
      @JsonProperty("document_id") @JsonAlias("documentId") String documentId,
      String title,
      @JsonProperty("source_enclave") @JsonAlias("sourceEnclave") String sourceEnclave,
      @JsonProperty("target_tlp") @JsonAlias("targetTlp") String targetTlp,
      @JsonProperty("unresolved_contradictions") @JsonAlias("unresolvedContradictions")
          int unresolvedContradictions,
      List<CitationSpan> citations) {}

  public record VerifiedCitationSpan(
      @JsonProperty("span_id") String spanId,
      @JsonProperty("source_ref") String sourceRef,
      @JsonProperty("verified_sha256") String verifiedSha256,
      boolean matched) {}

  public record EpistemicPublishClearance(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("document_id") String documentId,
      String title,
      @JsonProperty("cleared_for_tlp_clear") boolean clearedForTlpClear,
      @JsonProperty("effective_tlp") String effectiveTlp,
      @JsonProperty("verified_span_count") int verifiedSpanCount,
      @JsonProperty("total_span_count") int totalSpanCount,
      @JsonProperty("grounding_ratio") double groundingRatio,
      @JsonProperty("unresolved_contradictions") int unresolvedContradictions,
      @JsonProperty("artifact_sha256") String artifactSha256,
      @JsonProperty("requires_ed25519_signature") boolean requiresEd25519Signature,
      @JsonProperty("db_writes") int dbWrites,
      List<VerifiedCitationSpan> verifiedSpans) {}

  /**
   * {@code #049} {@code inbox.epistemic_publish_gate}: enforces 100% citation-span SHA-256
   * verification (failing closed with {@code 422 BROKEN_PROVENANCE_SPAN}), zero unresolved
   * contradictions ({@code 409 UNRESOLVED_CONTRADICTION}), and custody clearance before granting
   * {@code TLP:CLEAR}.
   */
  public EpistemicPublishClearance evaluateEpistemicPublishGate(
      EpistemicPublishGateRequest request) {
    if (request == null || isBlank(request.documentId())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidEpistemicPublishRequest");
    }

    String enclave =
        isBlank(request.sourceEnclave())
            ? "internal_eng"
            : request.sourceEnclave().trim().toLowerCase(Locale.ROOT);
    String targetTlp =
        isBlank(request.targetTlp())
            ? "TLP:CLEAR"
            : request.targetTlp().trim().toUpperCase(Locale.ROOT);

    if ("TLP:CLEAR".equals(targetTlp) && NON_PUBLISHABLE_ENCLAVES.contains(enclave)) {
      throw new ResponseStatusException(HttpStatus.FORBIDDEN, CODE_TLP_CUSTODY_BLOCKED);
    }

    List<CitationSpan> citations = request.citations();
    if (citations == null || citations.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, CODE_BROKEN_PROVENANCE_SPAN);
    }

    List<VerifiedCitationSpan> verified = new ArrayList<>(citations.size());
    StringBuilder artifactSeed = new StringBuilder(request.documentId().trim()).append('|');
    for (CitationSpan span : citations) {
      if (span == null
          || isBlank(span.spanId())
          || isBlank(span.sourceRef())
          || isBlank(span.excerpt())
          || isBlank(span.claimedSha256())) {
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, CODE_BROKEN_PROVENANCE_SPAN);
      }
      String claimed = normalizeDigestOrThrowProvenance(span.claimedSha256());
      String computed = sha256Prefixed(span.excerpt());
      if (!computed.equals(claimed)) {
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, CODE_BROKEN_PROVENANCE_SPAN);
      }
      verified.add(new VerifiedCitationSpan(span.spanId().trim(), span.sourceRef().trim(), computed, true));
      artifactSeed.append(span.spanId().trim()).append('=').append(computed).append(';');
    }

    if (request.unresolvedContradictions() != 0) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_UNRESOLVED_CONTRADICTION);
    }

    return new EpistemicPublishClearance(
        PLUGIN_EPISTEMIC_GATE,
        PLUGIN_NUM_EPISTEMIC_GATE,
        request.documentId().trim(),
        isBlank(request.title()) ? request.documentId().trim() : request.title().trim(),
        "TLP:CLEAR".equals(targetTlp),
        targetTlp,
        verified.size(),
        citations.size(),
        1.0,
        0,
        sha256Prefixed(artifactSeed.toString()),
        true,
        0,
        Collections.unmodifiableList(verified));
  }

  // ---------------------------------------------------------------------------
  // #050 inbox.morphe_layout_reviewer & #051 inbox.oikos_rollout_gate
  // ---------------------------------------------------------------------------

  public record MorpheLayoutReviewRequest(
      @JsonProperty("capsule_id") @JsonAlias("capsuleId") String capsuleId,
      String pdk,
      @JsonProperty("custody_mode") @JsonAlias("custodyMode") String custodyMode,
      @JsonProperty("power_delta_mw") @JsonAlias("powerDeltaMw") double powerDeltaMw,
      @JsonProperty("freq_mhz") @JsonAlias("freqMhz") double freqMhz,
      @JsonProperty("area_um2") @JsonAlias("areaUm2") double areaUm2,
      @JsonProperty("sta_worst_setup_slack_ns") @JsonAlias("staWorstSetupSlackNs")
          double staWorstSetupSlackNs,
      @JsonProperty("sta_worst_hold_slack_ns") @JsonAlias("staWorstHoldSlackNs")
          double staWorstHoldSlackNs,
      @JsonProperty("drc_violations") @JsonAlias("drcViolations") int drcViolations,
      @JsonProperty("lvs_mismatches") @JsonAlias("lvsMismatches") int lvsMismatches,
      @JsonProperty("chora_worst_droop_mv") @JsonAlias("choraWorstDroopMv")
          double choraWorstDroopMv,
      @JsonProperty("chora_peak_junction_c") @JsonAlias("choraPeakJunctionC")
          double choraPeakJunctionC,
      @JsonProperty("gdsii_sha256") @JsonAlias("gdsiiSha256") String gdsiiSha256) {}

  public record MorpheLayoutReviewProjection(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("custody_role") String custodyRole,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("sql_write_permissions") List<String> sqlWritePermissions,
      @JsonProperty("capsule_id") String capsuleId,
      String pdk,
      @JsonProperty("custody_mode") String custodyMode,
      @JsonProperty("effective_tlp") String effectiveTlp,
      @JsonProperty("nda_locked") boolean ndaLocked,
      @JsonProperty("timing_clean") boolean timingClean,
      @JsonProperty("physical_clean") boolean physicalClean,
      @JsonProperty("ready_for_signoff") boolean readyForSignoff,
      @JsonProperty("requires_ed25519_signature") boolean requiresEd25519Signature,
      @JsonProperty("artifact_sha256") String artifactSha256,
      Map<String, Object> metrics) {}

  public MorpheLayoutReviewProjection projectMorpheLayoutReviewer(MorpheLayoutReviewRequest req) {
    if (req == null || isBlank(req.capsuleId()) || isBlank(req.pdk())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidMorpheLayoutRequest");
    }
    String custodyMode =
        isBlank(req.custodyMode())
            ? "open_pdk_local"
            : req.custodyMode().trim().toLowerCase(Locale.ROOT);
    boolean ndaLocked = "pdk_nda_airgap".equals(custodyMode);
    String effectiveTlp = ndaLocked ? "TLP:RED" : "TLP:AMBER";
    boolean timingClean = req.staWorstSetupSlackNs() >= 0.0 && req.staWorstHoldSlackNs() >= 0.0;
    boolean physicalClean = req.drcViolations() == 0 && req.lvsMismatches() == 0;
    boolean ready = timingClean && physicalClean;
    String artifactSha =
        isBlank(req.gdsiiSha256())
            ? sha256Prefixed(req.capsuleId() + "|" + req.pdk() + "|" + req.areaUm2())
            : AuditDecisionLedgerService.normalizeDigest(req.gdsiiSha256());

    Map<String, Object> metrics = new LinkedHashMap<>();
    metrics.put("power_delta_mw", req.powerDeltaMw());
    metrics.put("freq_mhz", req.freqMhz());
    metrics.put("area_um2", req.areaUm2());
    metrics.put("sta_worst_setup_slack_ns", req.staWorstSetupSlackNs());
    metrics.put("sta_worst_hold_slack_ns", req.staWorstHoldSlackNs());
    metrics.put("drc_violations", req.drcViolations());
    metrics.put("lvs_mismatches", req.lvsMismatches());
    metrics.put("chora_worst_droop_mv", req.choraWorstDroopMv());
    metrics.put("chora_peak_junction_c", req.choraPeakJunctionC());

    return new MorpheLayoutReviewProjection(
        PLUGIN_MORPHE_REVIEWER,
        PLUGIN_NUM_MORPHE_REVIEWER,
        "reviewer_gate",
        true,
        0,
        List.of(),
        req.capsuleId().trim(),
        req.pdk().trim(),
        custodyMode,
        effectiveTlp,
        ndaLocked,
        timingClean,
        physicalClean,
        ready,
        true,
        artifactSha,
        Collections.unmodifiableMap(metrics));
  }

  public record OikosRolloutGateRequest(
      @JsonProperty("rollout_id") @JsonAlias("rolloutId") String rolloutId,
      @JsonProperty("target_host") @JsonAlias("targetHost") String targetHost,
      @JsonProperty("nixos_generation") @JsonAlias("nixosGeneration") String nixosGeneration,
      @JsonProperty("policy_reachability_added") @JsonAlias("policyReachabilityAdded")
          List<String> policyReachabilityAdded,
      @JsonProperty("policy_reachability_removed") @JsonAlias("policyReachabilityRemoved")
          List<String> policyReachabilityRemoved,
      @JsonProperty("enclave_purge_targets") @JsonAlias("enclavePurgeTargets")
          List<String> enclavePurgeTargets,
      @JsonProperty("manifest_sha256") @JsonAlias("manifestSha256") String manifestSha256) {}

  public record OikosRolloutGateProjection(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("custody_role") String custodyRole,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("sql_write_permissions") List<String> sqlWritePermissions,
      @JsonProperty("rollout_id") String rolloutId,
      @JsonProperty("target_host") String targetHost,
      @JsonProperty("nixos_generation") String nixosGeneration,
      @JsonProperty("policy_reachability_diff_count") int policyReachabilityDiffCount,
      @JsonProperty("enclave_purge_count") int enclavePurgeCount,
      @JsonProperty("effective_tlp") String effectiveTlp,
      @JsonProperty("requires_ed25519_signature") boolean requiresEd25519Signature,
      @JsonProperty("artifact_sha256") String artifactSha256,
      @JsonProperty("added_paths") List<String> addedPaths,
      @JsonProperty("removed_paths") List<String> removedPaths) {}

  public OikosRolloutGateProjection projectOikosRolloutGate(OikosRolloutGateRequest req) {
    if (req == null || isBlank(req.rolloutId()) || isBlank(req.targetHost())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidOikosRolloutRequest");
    }
    List<String> added = req.policyReachabilityAdded() == null ? List.of() : List.copyOf(req.policyReachabilityAdded());
    List<String> removed = req.policyReachabilityRemoved() == null ? List.of() : List.copyOf(req.policyReachabilityRemoved());
    List<String> purges = req.enclavePurgeTargets() == null ? List.of() : List.copyOf(req.enclavePurgeTargets());
    String generation = isBlank(req.nixosGeneration()) ? "gen-next" : req.nixosGeneration().trim();
    String artifactSha =
        isBlank(req.manifestSha256())
            ? sha256Prefixed(req.rolloutId() + "|" + req.targetHost() + "|" + generation)
            : AuditDecisionLedgerService.normalizeDigest(req.manifestSha256());

    return new OikosRolloutGateProjection(
        PLUGIN_OIKOS_ROLLOUT_GATE,
        PLUGIN_NUM_OIKOS_ROLLOUT_GATE,
        "reviewer_gate",
        true,
        0,
        List.of(),
        req.rolloutId().trim(),
        req.targetHost().trim(),
        generation,
        added.size() + removed.size(),
        purges.size(),
        "TLP:RED",
        true,
        artifactSha,
        added,
        removed);
  }

  // ---------------------------------------------------------------------------
  // #055, #056, #063 Read-Only Stateless Projectors (MODULO-ARCH-002: db_writes == 0)
  // ---------------------------------------------------------------------------

  public record PraxisNodeStatus(
      @JsonProperty("node_id") @JsonAlias("nodeId") String nodeId,
      String state,
      @JsonProperty("gate_plugin_id") @JsonAlias("gatePluginId") String gatePluginId) {}

  public record PraxisGraphMonitorRequest(
      @JsonProperty("graph_id") @JsonAlias("graphId") String graphId,
      @JsonProperty("active_worktrees") @JsonAlias("activeWorktrees") int activeWorktrees,
      @JsonProperty("max_worktrees") @JsonAlias("maxWorktrees") int maxWorktrees,
      @JsonProperty("git_bundle_recovery_ref") @JsonAlias("gitBundleRecoveryRef")
          String gitBundleRecoveryRef,
      List<PraxisNodeStatus> nodes) {}

  public record PraxisGraphMonitorProjection(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      String storage,
      @JsonProperty("custody_role") String custodyRole,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("sql_write_permissions") List<String> sqlWritePermissions,
      @JsonProperty("graph_id") String graphId,
      @JsonProperty("active_worktrees") int activeWorktrees,
      @JsonProperty("max_worktrees") int maxWorktrees,
      @JsonProperty("worktree_quota_ok") boolean worktreeQuotaOk,
      @JsonProperty("paused_human_gates") int pausedHumanGates,
      @JsonProperty("git_bundle_recovery_ref") String gitBundleRecoveryRef,
      List<PraxisNodeStatus> nodes) {}

  public PraxisGraphMonitorProjection projectPraxisGraphMonitor(PraxisGraphMonitorRequest req) {
    String graphId = req == null || isBlank(req.graphId()) ? "praxis-graph-default" : req.graphId().trim();
    int maxWt = req == null || req.maxWorktrees() <= 0 ? 4 : req.maxWorktrees();
    int activeWt = req == null ? 0 : Math.max(0, req.activeWorktrees());
    List<PraxisNodeStatus> nodes =
        req == null || req.nodes() == null ? List.of() : List.copyOf(req.nodes());
    int paused =
        (int)
            nodes.stream()
                .filter(n -> n != null && "AWAITING_HUMAN_SIGNOFF".equalsIgnoreCase(n.state()))
                .count();
    String bundleRef =
        req == null || isBlank(req.gitBundleRecoveryRef())
            ? "bundle://praxis/" + graphId + "/latest.bundle"
            : req.gitBundleRecoveryRef().trim();

    return new PraxisGraphMonitorProjection(
        PLUGIN_PRAXIS_MONITOR,
        PLUGIN_NUM_PRAXIS_MONITOR,
        "stateless_projector",
        "stateless_projector",
        true,
        0,
        List.of(),
        graphId,
        activeWt,
        maxWt,
        activeWt <= maxWt,
        paused,
        bundleRef,
        nodes);
  }

  public record TechneSessionInspectorRequest(
      @JsonProperty("session_id") @JsonAlias("sessionId") String sessionId,
      @JsonProperty("turn_count") @JsonAlias("turnCount") int turnCount,
      @JsonProperty("prefix_guard_cache_hit_rate") @JsonAlias("prefixGuardCacheHitRate")
          double prefixGuardCacheHitRate,
      @JsonProperty("spill_2kib_count") @JsonAlias("spill2kibCount") int spill2kibCount,
      @JsonProperty("lsp_errors_before") @JsonAlias("lspErrorsBefore") int lspErrorsBefore,
      @JsonProperty("lsp_errors_after") @JsonAlias("lspErrorsAfter") int lspErrorsAfter,
      @JsonProperty("active_tool_mounts") @JsonAlias("activeToolMounts")
          List<String> activeToolMounts) {}

  public record TechneSessionInspectorProjection(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      String storage,
      @JsonProperty("custody_role") String custodyRole,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("sql_write_permissions") List<String> sqlWritePermissions,
      @JsonProperty("session_id") String sessionId,
      @JsonProperty("turn_count") int turnCount,
      @JsonProperty("prefix_guard_cache_hit_rate") double prefixGuardCacheHitRate,
      @JsonProperty("spill_2kib_count") int spill2kibCount,
      @JsonProperty("lsp_error_delta") int lspErrorDelta,
      @JsonProperty("active_tool_mounts") List<String> activeToolMounts) {}

  public TechneSessionInspectorProjection projectTechneSessionInspector(
      TechneSessionInspectorRequest req) {
    String sessionId =
        req == null || isBlank(req.sessionId()) ? "techne-session-default" : req.sessionId().trim();
    int turns = req == null ? 0 : Math.max(0, req.turnCount());
    double cacheHit = req == null ? 0.0 : Math.max(0.0, Math.min(1.0, req.prefixGuardCacheHitRate()));
    int spills = req == null ? 0 : Math.max(0, req.spill2kibCount());
    int delta = req == null ? 0 : req.lspErrorsAfter() - req.lspErrorsBefore();
    List<String> mounts =
        req == null || req.activeToolMounts() == null
            ? List.of()
            : List.copyOf(req.activeToolMounts());

    return new TechneSessionInspectorProjection(
        PLUGIN_TECHNE_INSPECTOR,
        PLUGIN_NUM_TECHNE_INSPECTOR,
        "stateless_projector",
        "stateless_projector",
        true,
        0,
        List.of(),
        sessionId,
        turns,
        cacheHit,
        spills,
        delta,
        mounts);
  }

  public record MorpheEdaViewportRequest(
      @JsonProperty("design_id") @JsonAlias("designId") String designId,
      @JsonProperty("custody_mode") @JsonAlias("custodyMode") String custodyMode,
      @JsonProperty("rtl_modules") @JsonAlias("rtlModules") List<String> rtlModules,
      @JsonProperty("systemrdl_csr_count") @JsonAlias("systemrdlCsrCount") int systemrdlCsrCount,
      @JsonProperty("waveform_window") @JsonAlias("waveformWindow") String waveformWindow,
      @JsonProperty("gdsii_layers") @JsonAlias("gdsiiLayers") List<String> gdsiiLayers,
      @JsonProperty("kicad_pcb_layers") @JsonAlias("kicadPcbLayers") int kicadPcbLayers) {}

  public record MorpheEdaViewportProjection(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      String storage,
      @JsonProperty("custody_role") String custodyRole,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("db_writes") int dbWrites,
      @JsonProperty("sql_write_permissions") List<String> sqlWritePermissions,
      @JsonProperty("design_id") String designId,
      @JsonProperty("custody_mode") String custodyMode,
      @JsonProperty("effective_tlp") String effectiveTlp,
      @JsonProperty("rtl_modules") List<String> rtlModules,
      @JsonProperty("systemrdl_csr_count") int systemrdlCsrCount,
      @JsonProperty("waveform_window") String waveformWindow,
      @JsonProperty("gdsii_layers") List<String> gdsiiLayers,
      @JsonProperty("kicad_pcb_layers") int kicadPcbLayers) {}

  public MorpheEdaViewportProjection projectMorpheEdaViewport(MorpheEdaViewportRequest req) {
    String designId =
        req == null || isBlank(req.designId()) ? "morphe-eda-default" : req.designId().trim();
    String custodyMode =
        req == null || isBlank(req.custodyMode())
            ? "open_pdk_local"
            : req.custodyMode().trim().toLowerCase(Locale.ROOT);
    String effectiveTlp = "pdk_nda_airgap".equals(custodyMode) ? "TLP:RED" : "TLP:AMBER";
    List<String> rtl =
        req == null || req.rtlModules() == null ? List.of() : List.copyOf(req.rtlModules());
    int csrCount = req == null ? 0 : Math.max(0, req.systemrdlCsrCount());
    String waveform =
        req == null || isBlank(req.waveformWindow()) ? "0ns..1000ns (FST)" : req.waveformWindow().trim();
    List<String> gdsLayers =
        req == null || req.gdsiiLayers() == null ? List.of() : List.copyOf(req.gdsiiLayers());
    int pcbLayers = req == null ? 0 : Math.max(0, req.kicadPcbLayers());

    return new MorpheEdaViewportProjection(
        PLUGIN_MORPHE_EDA,
        PLUGIN_NUM_MORPHE_EDA,
        "stateless_projector",
        "stateless_projector",
        true,
        0,
        List.of(),
        designId,
        custodyMode,
        effectiveTlp,
        rtl,
        csrCount,
        waveform,
        gdsLayers,
        pcbLayers);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private static String normalizeDigestOrThrowProvenance(String raw) {
    String clean = raw.trim().toLowerCase(Locale.ROOT);
    if (clean.startsWith("sha256:")) {
      clean = clean.substring("sha256:".length());
    }
    if (!HEX64.matcher(clean).matches()) {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, CODE_BROKEN_PROVENANCE_SPAN);
    }
    return "sha256:" + clean;
  }

  public static String sha256Prefixed(String text) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      return "sha256:"
          + HexFormat.of().formatHex(md.digest((text == null ? "" : text).getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  private static boolean isBlank(String value) {
    return value == null || value.isBlank();
  }
}
