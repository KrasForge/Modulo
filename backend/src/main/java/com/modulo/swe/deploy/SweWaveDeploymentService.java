package com.modulo.swe.deploy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisRuns;
import com.modulo.swe.EnclaveRecords;
import com.modulo.swe.SweGitHub;
import com.modulo.swe.SweProblem;
import com.modulo.swe.SweSource;
import com.modulo.swe.deploy.SweWavePartitioner.BlockedPackage;
import com.modulo.swe.deploy.SweWavePartitioner.Compilation;
import com.modulo.swe.deploy.SweWavePartitioner.CompiledWave;
import com.modulo.swe.deploy.SweWavePartitioner.PlannedCell;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Orchestrates preflight compilation, atomic inline approval signing, wave launch, live cell
 * steering, and wave advancement for SWE Agent Wave Deployment (PR #168-C).
 */
@Service
public class SweWaveDeploymentService {
  public static final Set<String> TLP_RED_ENCLAVES =
      Set.of("personal_vault", "engagement_airgap", "pdk_nda_airgap");
  public static final Set<String> CLOUD_POOLS = Set.of("claude", "codex", "gemini", "auto");
  public static final String LOCAL_POOL = "local_llama";
  public static final int INTERACTIVE_QUOTA_FLOOR_PCT = 20;
  public static final Set<String> HANDOFF_MODES = Set.of("manual_gate", "auto_on_green");
  public static final Set<String> STEER_ACTIONS =
      Set.of("inject_note", "pause", "resume", "retry_verify", "abort_and_bundle", "request_changes", "sign_arbitration");
  public static final int DEFAULT_MAX_TURNS = 12;
  private static final String GENESIS_MERKLE = "0".repeat(64);
  private static final String SIGNER_KEY_ID = "modulo-swe-deploy-v1";

  private final JdbcTemplate jdbc;
  private final EnclaveRecords records;
  private final SweGitHub github;
  private final ObjectMapper json;
  private final PraxisRuns praxisRuns;
  private final Function<String, JsonNode> quotaLookup;

  @Autowired
  public SweWaveDeploymentService(
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      SweGitHub github,
      ObjectMapper json,
      ObjectProvider<PraxisClient> praxisClients,
      PraxisRuns praxisRuns) {
    this(jdbc, transactions, github, json, praxisRuns, onBehalfOf -> {
      PraxisClient client = praxisClients.getIfAvailable();
      if (client == null || onBehalfOf == null || onBehalfOf.isBlank()) return null;
      try {
        return client.quota(onBehalfOf);
      } catch (RuntimeException ignored) {
        return null;
      }
    });
  }

  /** Package-private test constructor allowing deterministic quota injection. */
  SweWaveDeploymentService(
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      SweGitHub github,
      ObjectMapper json,
      PraxisRuns praxisRuns,
      Function<String, JsonNode> quotaLookup) {
    this.jdbc = jdbc;
    this.records = new EnclaveRecords(jdbc, transactions, json);
    this.github = github;
    this.json = json;
    this.praxisRuns = praxisRuns;
    this.quotaLookup = quotaLookup;
  }

  public record PreflightRequest(
      String enclave,
      String repo,
      String releaseSlice,
      List<String> packageIds,
      Integer maxWorktrees) {}

  public record LaunchRequest(
      String enclave,
      String repo,
      String releaseSlice,
      List<String> packageIds,
      Integer maxWorktrees,
      String expectedCapsuleSha256,
      String expectedBaseCommitSha,
      String pool,
      String waveHandoffMode,
      String approvalNote,
      Integer maxTurns,
      Boolean runBasanosReaudit) {
    /** Backwards-compatible 10-arg constructor for callers omitting maxTurns / runBasanosReaudit. */
    public LaunchRequest(
        String enclave,
        String repo,
        String releaseSlice,
        List<String> packageIds,
        Integer maxWorktrees,
        String expectedCapsuleSha256,
        String expectedBaseCommitSha,
        String pool,
        String waveHandoffMode,
        String approvalNote) {
      this(enclave, repo, releaseSlice, packageIds, maxWorktrees, expectedCapsuleSha256,
          expectedBaseCommitSha, pool, waveHandoffMode, approvalNote, DEFAULT_MAX_TURNS, Boolean.TRUE);
    }
  }

  public record SteerRequest(
      String enclave,
      String action,
      String note) {}

  // ------------------------------------------------------------------ list

  public ObjectNode listDeployments(long owner, String enclave, String repo) {
    SweGitHub.repo(repo);
    return records.inside(enclave, () -> {
      List<String> runRows = jdbc.queryForList(
          "select (to_jsonb(r) - 'owner_id' - 'custody_tier')::text from swe_deployment_runs r "
              + "where owner_id=? and custody_tier=? and repo=? order by created_at desc limit 10",
          String.class, owner, enclave, repo);
      ObjectNode out = json.createObjectNode();
      out.put("repo", repo);
      out.put("enclave", enclave);
      out.put("cloud_pools_locked", TLP_RED_ENCLAVES.contains(enclave));
      ArrayNode runs = out.putArray("runs");
      int activeRuns = 0;
      int activeWorktrees = 0;
      for (String raw : runRows) {
        ObjectNode run = (ObjectNode) records.read(raw);
        UUID deploymentId = UUID.fromString(run.path("deployment_id").asText());
        ArrayNode cells = loadCells(owner, enclave, deploymentId);
        run.set("cells", cells);
        runs.add(run);
        String status = run.path("status").asText("");
        if ("running".equals(status) || "quota_parked".equals(status) || "paused".equals(status)) {
          activeRuns++;
        }
        for (JsonNode cell : cells) {
          String cs = cell.path("status").asText("");
          if ("running".equals(cs) || "verifying".equals(cs)) activeWorktrees++;
        }
      }
      out.put("active_run_count", activeRuns);
      out.put("active_worktrees", activeWorktrees);
      return out;
    });
  }

  // -------------------------------------------------------------- preflight

  public ObjectNode preflight(long owner, PraxisIdentity.Principal principal, PreflightRequest req) {
    String enclave = requireEnclave(req.enclave());
    String repo = SweGitHub.repo(req.repo());
    int maxSlots = clampSlots(req.maxWorktrees());

    SourceContext sourceCtx = loadSourceContext(enclave, repo);
    Set<String> requested = req.packageIds() == null ? Set.of() : new LinkedHashSet<>(req.packageIds());

    Compilation compiled = records.inside(enclave, () -> {
      List<JsonNode> packages = loadPackages(owner, enclave, repo);
      List<JsonNode> links = loadLinks(owner, enclave, repo);
      return SweWavePartitioner.compile(
          json, repo, req.releaseSlice(), sourceCtx.commitSha(), packages, links, requested, sourceCtx.dsmCycles(), maxSlots);
    });

    boolean cloudLocked = TLP_RED_ENCLAVES.contains(enclave);
    JsonNode quota = cloudLocked ? null : fetchQuota(principal);
    boolean quotaLow = !cloudLocked && isCloudQuotaAtOrBelowFloor(quota, "auto");

    ObjectNode out = json.createObjectNode();
    out.put("plan_id", compiled.planId());
    out.put("repo", repo);
    out.put("enclave", enclave);
    out.put("base_commit_sha", compiled.baseCommitSha());
    out.put("capsule_sha256", compiled.capsuleSha256());
    out.put("max_active_worktrees", maxSlots);
    out.put("cloud_pools_locked", cloudLocked);
    out.put("recommended_pool", cloudLocked ? LOCAL_POOL : "auto");
    out.put("quota_floor_pct", INTERACTIVE_QUOTA_FLOOR_PCT);
    out.put("quota_parked_expected", quotaLow);
    out.set("quota", quota == null ? json.nullNode() : quota);
    int readyCount = compiled.waves().stream().mapToInt(w -> w.cells().size()).sum();
    out.put("ready_count", readyCount);
    out.put("blocked_count", compiled.heldBack().size());
    out.set("waves", toWavesJson(compiled.waves()));
    out.set("held_back", toBlockedJson(compiled.heldBack()));
    out.set("dsm_cycles", json.valueToTree(compiled.dsmCycles()));
    return out;
  }

  // ----------------------------------------------------------------- launch

  public ObjectNode launch(long owner, PraxisIdentity.Principal principal, LaunchRequest req) {
    String enclave = requireEnclave(req.enclave());
    String repo = SweGitHub.repo(req.repo());
    String handoff = (req.waveHandoffMode() == null || req.waveHandoffMode().isBlank())
        ? "manual_gate" : req.waveHandoffMode().trim();
    if (!HANDOFF_MODES.contains(handoff)) {
      throw new SweProblem(400, "invalid_wave_handoff_mode");
    }

    String pool = (req.pool() == null || req.pool().isBlank())
        ? (TLP_RED_ENCLAVES.contains(enclave) ? LOCAL_POOL : "auto")
        : req.pool().trim();

    // DEPLOY-INV-05: TLP:RED custody firewall — cloud pools strictly denied
    if (TLP_RED_ENCLAVES.contains(enclave) && !LOCAL_POOL.equals(pool)) {
      throw new SweProblem(403, "CUSTODY_EGRESS_DENIED", Map.of(
          "enclave", enclave,
          "requested_pool", pool,
          "allowed_pool", LOCAL_POOL));
    }
    if (!LOCAL_POOL.equals(pool) && !CLOUD_POOLS.contains(pool)) {
      throw new SweProblem(400, "unknown_pool");
    }

    int maxSlots = clampSlots(req.maxWorktrees());
    int maxTurns = clampMaxTurns(req.maxTurns());
    boolean runBasanosReaudit = req.runBasanosReaudit() == null || req.runBasanosReaudit();
    SourceContext sourceCtx = loadSourceContext(enclave, repo);
    Set<String> requested = req.packageIds() == null ? Set.of() : new LinkedHashSet<>(req.packageIds());

    // Fetch quota before DB transaction so network calls never hold a DB connection
    JsonNode quota = LOCAL_POOL.equals(pool) ? null : fetchQuota(principal);
    boolean quotaParked = !LOCAL_POOL.equals(pool) && isCloudQuotaAtOrBelowFloor(quota, pool);
    Instant parkedUntil = quotaParked ? resolveParkedUntil(quota) : null;

    LaunchPersisted persisted = records.inside(enclave, () -> {
      records.lock(owner);
      List<JsonNode> packages = loadPackages(owner, enclave, repo);
      List<JsonNode> links = loadLinks(owner, enclave, repo);
      Compilation compiled = SweWavePartitioner.compile(
          json, repo, req.releaseSlice(), sourceCtx.commitSha(), packages, links, requested, sourceCtx.dsmCycles(), maxSlots);

      // DEPLOY-INV-02: Uphill, missing EARS, open questions, or DSM cyclic packages blocked
      if (!requested.isEmpty() && !compiled.heldBack().isEmpty()) {
        throw new SweProblem(422, "UPHILL_OR_CYCLIC_PACKAGE_BLOCKED", Map.of(
            "held_back", toBlockedList(compiled.heldBack())));
      }
      int readyCount = compiled.waves().stream().mapToInt(w -> w.cells().size()).sum();
      if (readyCount == 0) {
        throw new SweProblem(422, "UPHILL_OR_CYCLIC_PACKAGE_BLOCKED", Map.of(
            "held_back", toBlockedList(compiled.heldBack())));
      }

      // DEPLOY-INV-04: Atomic ArtifactDrift verification
      String expectedDigest = req.expectedCapsuleSha256() == null ? "" : req.expectedCapsuleSha256().trim();
      String expectedBase = req.expectedBaseCommitSha() == null ? "" : req.expectedBaseCommitSha().trim();
      if (expectedDigest.isEmpty()
          || !expectedDigest.equals(compiled.capsuleSha256())
          || (!expectedBase.isEmpty() && !expectedBase.equals(compiled.baseCommitSha()))) {
        throw new SweProblem(409, "ArtifactDrift", Map.of(
            "expected_capsule_sha256", expectedDigest,
            "actual_capsule_sha256", compiled.capsuleSha256(),
            "expected_base_commit_sha", expectedBase,
            "actual_base_commit_sha", compiled.baseCommitSha()));
      }

      UUID deploymentId = UUID.randomUUID();
      String runStatus = quotaParked ? "quota_parked" : "running";

      // Record signed approval receipt in inbox_decision_ledger (#054 + #044)
      Receipt receipt = recordApprovalReceipt(
          owner, enclave, deploymentId, repo, compiled.planId(), compiled.capsuleSha256(),
          compiled.baseCommitSha(), pool, handoff, req.approvalNote());

      jdbc.update(
          "insert into swe_deployment_runs("
              + "deployment_id, owner_id, custody_tier, repo, plan_id, base_commit_sha, capsule_sha256, "
              + "approval_receipt_id, approval_signature, wave_handoff_mode, selected_pool, max_active_worktrees, "
              + "max_turns, run_basanos_reaudit, status, current_wave_index, wave_plan_json) "
              + "values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb)",
          deploymentId, owner, enclave, repo, compiled.planId(), compiled.baseCommitSha(), compiled.capsuleSha256(),
          receipt.receiptId(), receipt.signature(), handoff, pool, maxSlots,
          maxTurns, runBasanosReaudit, runStatus, 0, toWavesJson(compiled.waves()).toString());

      List<DispatchedCell> wave0ToDispatch = new ArrayList<>();
      for (CompiledWave wave : compiled.waves()) {
        for (PlannedCell cell : wave.cells()) {
          UUID cellId = UUID.randomUUID();
          String cellStatus = wave.waveIndex() == 0
              ? (quotaParked ? "quota_parked" : "running")
              : "queued";
          String cellStage = wave.waveIndex() == 0
              ? (quotaParked ? "quota_parked" : "edit")
              : "queued";
          java.sql.Timestamp parkedTs = ("quota_parked".equals(cellStatus) && parkedUntil != null)
              ? java.sql.Timestamp.from(parkedUntil)
              : null;
          jdbc.update(
              "insert into swe_deployment_cells("
                  + "cell_id, deployment_id, owner_id, custody_tier, package_id, wbs_code, package_title, "
                  + "wave_index, worktree_branch, parent_branch, predicted_files_json, pool_assigned, "
                  + "current_stage, status, parked_until_utc, started_at) "
                  + "values (?,?,?,?,?,?,?,?,?,?,?::jsonb,?,?,?,?,case when ?='running' then clock_timestamp() else null end)",
              cellId, deploymentId, owner, enclave, UUID.fromString(cell.packageId()), cell.wbsCode(), cell.title(),
              wave.waveIndex(), cell.worktreeBranch(), cell.parentBranch(),
              json.valueToTree(cell.predictedFiles()).toString(), pool, cellStage, cellStatus, parkedTs, cellStatus);

          if (wave.waveIndex() == 0 && !quotaParked) {
            transitionPackageInProgress(owner, enclave, UUID.fromString(cell.packageId()),
                "Wave 0 deployment " + deploymentId);
            wave0ToDispatch.add(new DispatchedCell(cellId, cell, deploymentId));
          }
        }
      }
      return new LaunchPersisted(deploymentId, compiled, receipt, wave0ToDispatch);
    });

    // Best-effort Praxis dispatch outside DB transaction when Praxis is configured
    if (!quotaParked && praxisRuns != null && praxisRuns.configured() && principal != null) {
      for (DispatchedCell cell : persisted.wave0ToDispatch()) {
        dispatchCellToPraxis(owner, enclave, repo, pool, principal, cell);
      }
    }

    return records.inside(enclave, () -> loadRun(owner, enclave, persisted.deploymentId()));
  }

  // ------------------------------------------------------------------ steer

  public ObjectNode steerCell(
      long owner,
      PraxisIdentity.Principal principal,
      UUID deploymentId,
      UUID cellId,
      SteerRequest req) {
    String enclave = requireEnclave(req.enclave());
    String action = req.action() == null ? "" : req.action().trim();
    if (!STEER_ACTIONS.contains(action)) {
      throw new SweProblem(400, "unknown_steer_action");
    }
    String cleanNote = req.note() == null ? "" : req.note().trim();
    if (cleanNote.length() > 1000) cleanNote = cleanNote.substring(0, 1000);

    String noteForLambda = cleanNote;
    SteerResult result = records.inside(enclave, () -> {
      records.lock(owner);
      List<String> rows = jdbc.queryForList(
          "select (to_jsonb(c) - 'owner_id' - 'custody_tier')::text from swe_deployment_cells c "
              + "where owner_id=? and custody_tier=? and deployment_id=? and cell_id=?",
          String.class, owner, enclave, deploymentId, cellId);
      if (rows.isEmpty()) throw new SweProblem(404, "not_found");
      JsonNode existing = records.read(rows.get(0));
      String currentStatus = existing.path("status").asText("");
      String currentStage = existing.path("current_stage").asText("edit");
      UUID pkgId = UUID.fromString(existing.path("package_id").asText());
      String nextStatus = switch (action) {
        case "pause" -> "paused";
        case "resume", "request_changes" -> "running";
        case "retry_verify" -> "verifying";
        case "abort_and_bundle" -> "aborted";
        case "sign_arbitration" -> "merged";
        default -> currentStatus;
      };
      String nextStage = switch (action) {
        case "resume", "request_changes" -> "edit";
        case "retry_verify" -> "diff_mutants";
        case "abort_and_bundle" -> "aborted";
        case "sign_arbitration" -> "merged";
        default -> currentStage;
      };
      ArrayNode notes = existing.path("steering_notes_json").isArray()
          ? ((ArrayNode) existing.path("steering_notes_json")).deepCopy()
          : json.createArrayNode();
      notes.addObject()
          .put("at", Instant.now().toString())
          .put("action", action)
          .put("note", noteForLambda);

      String arbitrationReceiptId = existing.path("arbitration_receipt_id").isNull()
          ? null : existing.path("arbitration_receipt_id").asText(null);
      if ("sign_arbitration".equals(action)) {
        String diffDigest = existing.path("diff_sha256").asText("");
        if (diffDigest.isBlank()) {
          diffDigest = sha256Hex(deploymentId + "|" + cellId + "|" + existing.path("worktree_branch").asText(""));
        }
        Receipt arbReceipt = recordArbitrationReceipt(
            owner, enclave, deploymentId, cellId, existing.path("wbs_code").asText(""),
            existing.path("worktree_branch").asText(""), diffDigest, noteForLambda);
        arbitrationReceiptId = arbReceipt.receiptId();
        transitionPackageStatus(owner, enclave, pkgId, "merged", "Signed #048 arbitration " + arbitrationReceiptId);
      } else if ("abort_and_bundle".equals(action)) {
        // Spec §4.2: Abort & bundle returns the WBS node to Ready
        transitionPackageStatus(owner, enclave, pkgId, "ready", "Aborted & bundled cell " + cellId);
      } else if ("request_changes".equals(action)) {
        transitionPackageStatus(owner, enclave, pkgId, "in_progress", "Requested changes on cell " + cellId);
      }

      jdbc.update(
          "update swe_deployment_cells set status=?, current_stage=?, arbitration_receipt_id=?, "
              + "steering_notes_json=?::jsonb, "
              + "finished_at=case when ? in ('aborted','merged') then clock_timestamp() else finished_at end, "
              + "updated_at=clock_timestamp() where cell_id=? and deployment_id=? and owner_id=?",
          nextStatus, nextStage, arbitrationReceiptId, notes.toString(), nextStatus, cellId, deploymentId, owner);

      reconcileRunStatus(owner, enclave, deploymentId);
      return new SteerResult(existing.path("praxis_process_id").asText(""), nextStatus);
    });

    // Forward control action to Praxis if linked
    if (!result.praxisProcessId().isBlank() && praxisRuns != null && praxisRuns.configured() && principal != null) {
      String praxisOp = switch (action) {
        case "pause" -> "suspend";
        case "resume" -> "resume";
        case "retry_verify" -> "retry";
        case "abort_and_bundle" -> "cancel";
        default -> null;
      };
      if (praxisOp != null) {
        try {
          JsonNode inspected = praxisRuns.inspect(result.praxisProcessId(), principal);
          String attemptId = inspected.path("attempt_id").asText("");
          if (!attemptId.isBlank()) {
            praxisRuns.control(result.praxisProcessId(), attemptId, praxisOp, principal);
          }
        } catch (RuntimeException ignored) {
          // Cell state is already persisted locally; Praxis control failures do not roll back operator steering.
        }
      }
    }

    return records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
  }

  // ----------------------------------------------------------- advance wave

  public ObjectNode advanceWave(long owner, PraxisIdentity.Principal principal, String enclaveRaw, UUID deploymentId) {
    String enclave = requireEnclave(enclaveRaw);
    JsonNode runMeta = records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
    String pool = runMeta.path("selected_pool").asText(LOCAL_POOL);
    String repo = runMeta.path("repo").asText("");
    JsonNode quota = LOCAL_POOL.equals(pool) ? null : fetchQuota(principal);
    boolean quotaParked = !LOCAL_POOL.equals(pool) && isCloudQuotaAtOrBelowFloor(quota, pool);

    List<DispatchedCell> activated = records.inside(enclave, () -> {
      records.lock(owner);
      Integer currentWave = jdbc.queryForObject(
          "select current_wave_index from swe_deployment_runs where deployment_id=? and owner_id=? and custody_tier=?",
          Integer.class, deploymentId, owner, enclave);
      if (currentWave == null) throw new SweProblem(404, "not_found");
      int nextWave = currentWave + 1;

      // Mark active cells in the completed wave as pr_ready if still running/verifying
      jdbc.update(
          "update swe_deployment_cells set status='pr_ready', current_stage='arbitration_ready', "
              + "finished_at=coalesce(finished_at, clock_timestamp()), "
              + "updated_at=clock_timestamp() where deployment_id=? and owner_id=? and wave_index=? and status in ('running','verifying')",
          deploymentId, owner, currentWave);

      List<String> nextRows = jdbc.queryForList(
          "select (to_jsonb(c) - 'owner_id' - 'custody_tier')::text from swe_deployment_cells c "
              + "where deployment_id=? and owner_id=? and custody_tier=? and wave_index=?",
          String.class, deploymentId, owner, enclave, nextWave);

      List<DispatchedCell> toDispatch = new ArrayList<>();
      if (nextRows.isEmpty()) {
        jdbc.update(
            "update swe_deployment_runs set status='completed', updated_at=clock_timestamp() "
                + "where deployment_id=? and owner_id=?",
            deploymentId, owner);
        return toDispatch;
      }

      String nextCellStatus = quotaParked ? "quota_parked" : "running";
      String nextCellStage = quotaParked ? "quota_parked" : "edit";
      String nextRunStatus = quotaParked ? "quota_parked" : "running";
      java.sql.Timestamp nextParkedTs = quotaParked ? java.sql.Timestamp.from(resolveParkedUntil(quota)) : null;
      jdbc.update(
          "update swe_deployment_runs set current_wave_index=?, status=?, updated_at=clock_timestamp() "
              + "where deployment_id=? and owner_id=?",
          nextWave, nextRunStatus, deploymentId, owner);

      for (String raw : nextRows) {
        JsonNode cell = records.read(raw);
        UUID cellId = UUID.fromString(cell.path("cell_id").asText());
        UUID pkgId = UUID.fromString(cell.path("package_id").asText());
        jdbc.update(
            "update swe_deployment_cells set status=?, current_stage=?, parked_until_utc=?, "
                + "started_at=case when ?='running' then clock_timestamp() else started_at end, "
                + "updated_at=clock_timestamp() where cell_id=? and owner_id=?",
            nextCellStatus, nextCellStage, nextParkedTs, nextCellStatus, cellId, owner);
        if (!quotaParked) {
          transitionPackageInProgress(owner, enclave, pkgId, "Wave " + nextWave + " deployment " + deploymentId);
          toDispatch.add(new DispatchedCell(cellId, new PlannedCell(
              pkgId.toString(),
              cell.path("wbs_code").asText(),
              cell.path("package_title").asText(),
              nextWave,
              0,
              false,
              "",
              List.of(),
              cell.path("worktree_branch").asText(),
              cell.path("parent_branch").asText(),
              List.of(),
              List.of()), deploymentId));
        }
      }
      return toDispatch;
    });

    if (!quotaParked && praxisRuns != null && praxisRuns.configured() && principal != null) {
      for (DispatchedCell cell : activated) {
        dispatchCellToPraxis(owner, enclave, repo, pool, principal, cell);
      }
    }

    return records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
  }

  // ---------------------------------------------------------------- helpers

  private void dispatchCellToPraxis(
      long owner, String enclave, String repo, String pool, PraxisIdentity.Principal principal, DispatchedCell item) {
    try {
      ObjectNode spec = json.createObjectNode();
      spec.put("schema", "praxis.process-spec");
      spec.put("schema_version", 1);
      spec.put("objective", "Implement WBS " + item.cell().wbsCode() + " (" + item.cell().title() + ") in " + repo);
      spec.put("executor", LOCAL_POOL.equals(pool) ? "local" : pool);
      ObjectNode meta = spec.putObject("metadata").putObject("praxis_host");
      meta.put("enclave", enclave);
      meta.put("publish", false);
      meta.put("deployment_id", item.deploymentId().toString());
      meta.put("cell_id", item.cellId().toString());
      meta.put("branch", item.cell().worktreeBranch());
      meta.put("parent_branch", item.cell().parentBranch());
      String key = "swe-wave:" + item.deploymentId() + ":" + item.cellId();
      JsonNode receipt = praxisRuns.start(spec, key, principal);
      String processId = receipt.path("process_id").asText("");
      if (!processId.isBlank()) {
        records.inside(enclave, () -> {
          jdbc.update("update swe_deployment_cells set praxis_process_id=? where cell_id=? and owner_id=?",
              processId, item.cellId(), owner);
          return null;
        });
      }
    } catch (RuntimeException ignored) {
      // Praxis dispatch failure leaves the cell tracked in swe_deployment_cells for manual retry/steering.
    }
  }

  private void reconcileRunStatus(long owner, String enclave, UUID deploymentId) {
    List<String> statuses = jdbc.queryForList(
        "select status from swe_deployment_cells where deployment_id=? and owner_id=? and custody_tier=?",
        String.class, deploymentId, owner, enclave);
    if (statuses.isEmpty()) return;
    String next;
    if (statuses.stream().allMatch("aborted"::equals)) {
      next = "aborted";
    } else if (statuses.stream().anyMatch(s -> "running".equals(s) || "verifying".equals(s))) {
      next = "running";
    } else if (statuses.stream().anyMatch("quota_parked"::equals)) {
      next = "quota_parked";
    } else if (statuses.stream().anyMatch("paused"::equals)) {
      next = "paused";
    } else if (statuses.stream().allMatch(s -> "pr_ready".equals(s) || "merged".equals(s) || "aborted".equals(s))) {
      next = "completed";
    } else {
      next = "paused";
    }
    jdbc.update("update swe_deployment_runs set status=?, updated_at=clock_timestamp() where deployment_id=? and owner_id=?",
        next, deploymentId, owner);
  }

  private void transitionPackageInProgress(long owner, String enclave, UUID packageId, String reason) {
    transitionPackageStatus(owner, enclave, packageId, "in_progress", reason);
  }

  private void transitionPackageStatus(long owner, String enclave, UUID packageId, String targetStatus, String reason) {
    List<String> current = jdbc.queryForList(
        "select status from swe_wbs_packages where package_id=? and owner_id=? and custody_tier=?",
        String.class, packageId, owner, enclave);
    if (current.isEmpty()) return;
    String from = current.get(0);
    if (targetStatus.equals(from)) return;
    if ("in_progress".equals(targetStatus) && "merged".equals(from)) return;
    jdbc.update(
        "update swe_wbs_packages set status=?, revision=revision+1, updated_at=clock_timestamp() "
            + "where package_id=? and owner_id=?",
        targetStatus, packageId, owner);
    jdbc.update(
        "insert into swe_package_transitions(owner_id, custody_tier, package_id, from_status, to_status, override_reason) "
            + "values (?,?,?,?,?,?)",
        owner, enclave, packageId, from, targetStatus, reason);
  }

  private Receipt recordArbitrationReceipt(
      long owner,
      String enclave,
      UUID deploymentId,
      UUID cellId,
      String wbsCode,
      String branch,
      String diffSha256,
      String note) {
    List<String> prevRoots = jdbc.queryForList(
        "select entry_merkle_root from public.inbox_decision_ledger "
            + "where owner_id=? and custody_tier=? order by seq_no desc limit 1",
        String.class, owner, enclave);
    String prevRoot = prevRoots.isEmpty() ? GENESIS_MERKLE : prevRoots.get(0);
    String receiptId = "swe-arb048-" + cellId.toString().substring(0, 12);

    ObjectNode payload = json.createObjectNode();
    payload.put("deployment_id", deploymentId.toString());
    payload.put("cell_id", cellId.toString());
    payload.put("wbs_code", wbsCode);
    payload.put("branch", branch);
    payload.put("diff_sha256", diffSha256);
    if (note != null && !note.isBlank()) payload.put("note", note.trim());
    String canonical = payload.toString();
    String entryRoot = sha256Hex(prevRoot + "|" + receiptId + "|" + diffSha256 + "|" + canonical);
    String signature = "sig-v1:" + sha256Hex(SIGNER_KEY_ID + "|" + owner + "|" + enclave + "|" + entryRoot);

    jdbc.update(
        "insert into public.inbox_decision_ledger("
            + "receipt_id, owner_id, custody_tier, gate_plugin_id, boundary_item_id, verdict, "
            + "artifact_sha256, canonical_payload, signer_key_id, ed25519_signature, prev_merkle_root, entry_merkle_root) "
            + "values (?,?,?,?,null,'approved_signed',?,?,?,?,?,?)",
        receiptId, owner, enclave, "swe.diff_arbitrator_048",
        diffSha256, canonical, SIGNER_KEY_ID, signature, prevRoot, entryRoot);
    return new Receipt(receiptId, signature, entryRoot);
  }

  private Receipt recordApprovalReceipt(
      long owner,
      String enclave,
      UUID deploymentId,
      String repo,
      String planId,
      String capsuleSha256,
      String baseCommitSha,
      String pool,
      String handoff,
      String approvalNote) {
    List<String> prevRoots = jdbc.queryForList(
        "select entry_merkle_root from public.inbox_decision_ledger "
            + "where owner_id=? and custody_tier=? order by seq_no desc limit 1",
        String.class, owner, enclave);
    String prevRoot = prevRoots.isEmpty() ? GENESIS_MERKLE : prevRoots.get(0);
    String receiptId = "swe-deploy-" + deploymentId.toString().substring(0, 12);

    ObjectNode payload = json.createObjectNode();
    payload.put("deployment_id", deploymentId.toString());
    payload.put("repo", repo);
    payload.put("plan_id", planId);
    payload.put("base_commit_sha", baseCommitSha);
    payload.put("capsule_sha256", capsuleSha256);
    payload.put("pool", pool);
    payload.put("wave_handoff_mode", handoff);
    if (approvalNote != null && !approvalNote.isBlank()) {
      payload.put("note", approvalNote.trim());
    }
    String canonical = payload.toString();
    String entryRoot = sha256Hex(prevRoot + "|" + receiptId + "|" + capsuleSha256 + "|" + canonical);
    String signature = "sig-v1:" + sha256Hex(SIGNER_KEY_ID + "|" + owner + "|" + enclave + "|" + entryRoot);

    jdbc.update(
        "insert into public.inbox_decision_ledger("
            + "receipt_id, owner_id, custody_tier, gate_plugin_id, boundary_item_id, verdict, "
            + "artifact_sha256, canonical_payload, signer_key_id, ed25519_signature, prev_merkle_root, entry_merkle_root) "
            + "values (?,?,?,?,null,'approved_signed',?,?,?,?,?,?)",
        receiptId, owner, enclave, "swe.wave_deploy_gate",
        capsuleSha256, canonical, SIGNER_KEY_ID, signature, prevRoot, entryRoot);

    return new Receipt(receiptId, signature, entryRoot);
  }

  private ObjectNode loadRun(long owner, String enclave, UUID deploymentId) {
    List<String> rows = jdbc.queryForList(
        "select (to_jsonb(r) - 'owner_id' - 'custody_tier')::text from swe_deployment_runs r "
            + "where deployment_id=? and owner_id=? and custody_tier=?",
        String.class, deploymentId, owner, enclave);
    if (rows.isEmpty()) throw new SweProblem(404, "not_found");
    ObjectNode run = (ObjectNode) records.read(rows.get(0));
    run.set("cells", loadCells(owner, enclave, deploymentId));
    return run;
  }

  private ArrayNode loadCells(long owner, String enclave, UUID deploymentId) {
    return records.array(jdbc.queryForList(
        "select (to_jsonb(c) - 'owner_id' - 'custody_tier')::text from swe_deployment_cells c "
            + "where deployment_id=? and owner_id=? and custody_tier=? order by wave_index, wbs_code",
        String.class, deploymentId, owner, enclave));
  }

  private List<JsonNode> loadPackages(long owner, String enclave, String repo) {
    return jdbc.queryForList(
        "select (to_jsonb(t) - 'owner_id' - 'custody_tier')::text from swe_wbs_packages t "
            + "where owner_id=? and custody_tier=? and repo=? order by string_to_array(wbs_code, '.')::int[]",
        String.class, owner, enclave, repo).stream().map(records::read).toList();
  }

  private List<JsonNode> loadLinks(long owner, String enclave, String repo) {
    return jdbc.queryForList(
        "select (to_jsonb(t) - 'owner_id' - 'custody_tier')::text from swe_pdm_links t "
            + "where owner_id=? and custody_tier=? and repo=? order by link_id",
        String.class, owner, enclave, repo).stream().map(records::read).toList();
  }

  private SourceContext loadSourceContext(String enclave, String repo) {
    if (!"internal_eng".equals(enclave)) {
      return new SourceContext("offline-" + enclave, List.of());
    }
    try {
      SweGitHub.Source source = github.source(repo);
      SweSource.Graph graph = SweSource.graph(source, "");
      List<List<String>> cycles = SweWavePartitioner.findDsmCycles(graph);
      return new SourceContext(source.commit(), cycles);
    } catch (RuntimeException unavailable) {
      return new SourceContext("head", List.of());
    }
  }

  private JsonNode fetchQuota(PraxisIdentity.Principal principal) {
    if (quotaLookup == null) return null;
    String onBehalfOf = principal == null ? "local" : principal.onBehalfOf();
    return quotaLookup.apply(onBehalfOf);
  }

  /**
   * Checks DEPLOY-INV-05 20% interactive quota floor. Returns true if the requested cloud pool
   * (or all cloud pools when {@code pool == "auto"}) has remaining quota {@code <= 20%}.
   */
  public static boolean isCloudQuotaAtOrBelowFloor(JsonNode quota, String pool) {
    if (quota == null || !quota.isObject()) return false;
    JsonNode pools = quota.path("pools");
    if (!pools.isArray() || pools.isEmpty()) return false;

    List<JsonNode> matching = new ArrayList<>();
    for (JsonNode item : pools) {
      String id = item.path("id").asText(item.path("name").asText("")).toLowerCase();
      if (LOCAL_POOL.equals(id)) continue;
      if ("auto".equals(pool) || id.contains(pool.toLowerCase())) {
        matching.add(item);
      }
    }
    if (matching.isEmpty()) return false;

    for (JsonNode item : matching) {
      double remaining = remainingPercent(item);
      boolean paused = item.path("paused").asBoolean(false)
          || "paused".equalsIgnoreCase(item.path("state").asText(""))
          || "exhausted".equalsIgnoreCase(item.path("state").asText(""));
      if (!paused && remaining > INTERACTIVE_QUOTA_FLOOR_PCT) {
        return false;
      }
    }
    return true;
  }

  private static double remainingPercent(JsonNode poolNode) {
    if (poolNode.has("remaining_pct")) return poolNode.path("remaining_pct").asDouble(100.0);
    if (poolNode.has("remaining_percent")) return poolNode.path("remaining_percent").asDouble(100.0);
    if (poolNode.has("used_pct")) return 100.0 - poolNode.path("used_pct").asDouble(0.0);
    if (poolNode.has("utilization_pct")) return 100.0 - poolNode.path("utilization_pct").asDouble(0.0);
    JsonNode windows = poolNode.path("windows");
    if (windows.isArray() && !windows.isEmpty()) {
      double minRemaining = 100.0;
      for (JsonNode w : windows) {
        if (w.has("remaining_pct")) minRemaining = Math.min(minRemaining, w.path("remaining_pct").asDouble(100.0));
        else if (w.has("used_pct")) minRemaining = Math.min(minRemaining, 100.0 - w.path("used_pct").asDouble(0.0));
      }
      return minRemaining;
    }
    return 100.0;
  }

  private ArrayNode toWavesJson(List<CompiledWave> waves) {
    ArrayNode arr = json.createArrayNode();
    for (CompiledWave wave : waves) {
      ObjectNode w = arr.addObject();
      w.put("wave_index", wave.waveIndex());
      w.put("label", wave.label());
      ArrayNode cells = w.putArray("cells");
      for (PlannedCell c : wave.cells()) {
        ObjectNode cn = cells.addObject();
        cn.put("package_id", c.packageId());
        cn.put("wbs_code", c.wbsCode());
        cn.put("title", c.title());
        cn.put("wave_index", c.waveIndex());
        cn.put("wsjf", c.wsjf());
        cn.put("expedite", c.expedite());
        cn.put("component", c.component());
        cn.set("predicted_files", json.valueToTree(c.predictedFiles()));
        cn.put("worktree_branch", c.worktreeBranch());
        cn.put("parent_branch", c.parentBranch());
        cn.set("stacked_after_wbs", json.valueToTree(c.stackedAfterWbsCodes()));
        cn.set("dependency_wbs", json.valueToTree(c.dependencyWbsCodes()));
      }
    }
    return arr;
  }

  private ArrayNode toBlockedJson(List<BlockedPackage> blocked) {
    ArrayNode arr = json.createArrayNode();
    for (BlockedPackage b : blocked) {
      ObjectNode bn = arr.addObject();
      bn.put("package_id", b.packageId());
      bn.put("wbs_code", b.wbsCode());
      bn.put("title", b.title());
      bn.put("hill_position_pct", b.hillPositionPct());
      bn.put("component", b.component());
      bn.set("reasons", json.valueToTree(b.reasons()));
      bn.set("cycle_modules", json.valueToTree(b.cycleModules()));
    }
    return arr;
  }

  private List<Map<String, Object>> toBlockedList(List<BlockedPackage> blocked) {
    return blocked.stream().map(b -> {
      Map<String, Object> m = new LinkedHashMap<>();
      m.put("package_id", b.packageId());
      m.put("wbs_code", b.wbsCode());
      m.put("title", b.title());
      m.put("hill_position_pct", b.hillPositionPct());
      m.put("reasons", b.reasons());
      m.put("cycle_modules", b.cycleModules());
      return m;
    }).collect(Collectors.toList());
  }

  private static String requireEnclave(String enclave) {
    if (enclave == null || !EnclaveRecords.ENCLAVES.contains(enclave)) {
      throw new SweProblem(400, "unknown_enclave");
    }
    return enclave;
  }

  private static int clampSlots(Integer requested) {
    if (requested == null || requested <= 0) return SweWavePartitioner.DEFAULT_MAX_WORKTREES;
    return Math.max(1, Math.min(8, requested));
  }

  private static int clampMaxTurns(Integer requested) {
    if (requested == null || requested <= 0) return DEFAULT_MAX_TURNS;
    return Math.max(1, Math.min(50, requested));
  }

  private static Instant resolveParkedUntil(JsonNode quota) {
    if (quota != null && quota.path("pools").isArray()) {
      for (JsonNode pool : quota.path("pools")) {
        String raw = pool.path("reset_at").asText(pool.path("window_resets_at").asText(""));
        if (!raw.isBlank()) {
          try {
            return Instant.parse(raw);
          } catch (RuntimeException ignored) {
            // Fall through to default 5h window
          }
        }
      }
    }
    return Instant.now().plusSeconds(5L * 3600L);
  }

  private static String sha256Hex(String input) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private record SourceContext(String commitSha, List<List<String>> dsmCycles) {}
  private record Receipt(String receiptId, String signature, String entryMerkleRoot) {}
  private record DispatchedCell(UUID cellId, PlannedCell cell, UUID deploymentId) {}
  private record LaunchPersisted(UUID deploymentId, Compilation compilation, Receipt receipt, List<DispatchedCell> wave0ToDispatch) {}
  private record SteerResult(String praxisProcessId, String nextStatus) {}
}
