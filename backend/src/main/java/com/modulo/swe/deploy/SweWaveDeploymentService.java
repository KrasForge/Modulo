package com.modulo.swe.deploy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisProperties;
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
import java.time.Duration;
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
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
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
  public static final Set<String> CLOUD_POOLS =
      Set.of("claude", "claude_max", "codex", "gemini", "ultra_gemini", "ultra_partner", "auto", "auto_waterfall");
  public static final String LOCAL_POOL = "local_llama";
  public static final int INTERACTIVE_QUOTA_FLOOR_PCT = 20;
  private static final String AUTOMATIC = "auto_on_green";
  public static final Set<String> HANDOFF_MODES = Set.of("manual_gate", AUTOMATIC);
  public static final Set<String> STEER_ACTIONS =
      Set.of("inject_note", "pause", "resume", "retry_verify", "abort_and_bundle", "request_changes", "sign_arbitration");
  public static final int DEFAULT_MAX_TURNS = 12;
  private static final Logger log = LoggerFactory.getLogger(SweWaveDeploymentService.class);
  private static final String GENESIS_MERKLE = "0".repeat(64);
  private static final String SIGNER_KEY_ID = "modulo-swe-deploy-v1";
  /** How long a failed cell of an automatic run rests before each new attempt. After the last one it stays failed. */
  static final List<Duration> RETRY_AFTER = List.of(
      Duration.ofMinutes(1), Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(30), Duration.ofMinutes(60));
  /** A click or a dispatch that is still under way must not be mistaken for a stall. */
  private static final Duration SETTLE = Duration.ofSeconds(30);
  private static final Duration START_GRACE = Duration.ofMinutes(5);
  static final String WAITING = "running,verifying,paused";
  private static final Duration PULL_GRACE = Duration.ofMinutes(10);

  private final JdbcTemplate jdbc;
  private final EnclaveRecords records;
  private final SweGitHub github;
  private final ObjectMapper json;
  private final PraxisRuns praxisRuns;
  private final PraxisProperties praxisProperties;
  private final Function<String, JsonNode> quotaLookup;
  private SweWaveCellFinishHook cellHook;

  @Autowired(required = false)
  void setCellHook(SweWaveCellFinishHook hook) {
    cellHook = hook;
  }

  @Autowired
  public SweWaveDeploymentService(
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      SweGitHub github,
      ObjectMapper json,
      ObjectProvider<PraxisClient> praxisClients,
      PraxisRuns praxisRuns,
      ObjectProvider<PraxisProperties> praxisPropertiesProvider) {
    this(jdbc, transactions, github, json, praxisRuns, praxisPropertiesProvider.getIfAvailable(), onBehalfOf -> {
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
    this(jdbc, transactions, github, json, praxisRuns, null, quotaLookup);
  }

  /** Package-private test constructor allowing deterministic quota + PraxisProperties injection. */
  SweWaveDeploymentService(
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      SweGitHub github,
      ObjectMapper json,
      PraxisRuns praxisRuns,
      PraxisProperties praxisProperties,
      Function<String, JsonNode> quotaLookup) {
    this.jdbc = jdbc;
    this.records = new EnclaveRecords(jdbc, transactions, json);
    this.github = github;
    this.json = json;
    this.praxisRuns = praxisRuns;
    this.praxisProperties = praxisProperties;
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
          owner, enclave, deploymentId, "", repo, compiled.planId(), compiled.capsuleSha256(),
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

    // Dispatch Wave 0 cells to Praxis outside DB transaction
    if (!quotaParked && praxisRuns != null && praxisRuns.configured() && principal != null) {
      for (DispatchedCell cell : persisted.wave0ToDispatch()) {
        dispatchCellToPraxis(owner, enclave, repo, pool, maxTurns, principal, cell, null);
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

    // Forward control action to Praxis if linked; if resuming/retrying an unstarted cell, dispatch it now
    if (praxisRuns != null && praxisRuns.configured() && principal != null) {
      if (result.praxisProcessId().isBlank() && ("resume".equals(action) || "retry_verify".equals(action) || "request_changes".equals(action))) {
        dispatchSingleCellById(owner, enclave, deploymentId, cellId, principal, "r" + Instant.now().toEpochMilli());
      } else if (!result.praxisProcessId().isBlank()) {
        String praxisOp = switch (action) {
          case "pause" -> "suspend";
          case "resume", "request_changes" -> "resume";
          case "retry_verify" -> "retry";
          case "abort_and_bundle" -> "cancel";
          default -> null;
        };
        if (praxisOp != null) {
          try {
            JsonNode inspected = praxisRuns.inspect(result.praxisProcessId(), principal);
            String attemptId = inspected.path("attempt_id").asText("");
            if (!attemptId.isBlank()) {
              try {
                praxisRuns.control(result.praxisProcessId(), attemptId, praxisOp, principal);
              } catch (RuntimeException refused) {
                // A failed process that Praxis will not start again must not look like a running one.
                if ("retry".equals(praxisOp) && "failed".equals(inspected.path("state").asText())) {
                  records.inside(enclave, () -> {
                    markCellFailed(jdbc, records, owner, enclave, deploymentId, cellId, result.praxisProcessId(),
                        WAITING, "retry_refused", refused.getMessage());
                    return null;
                  });
                }
                throw refused;
              }
            }
          } catch (RuntimeException controlErr) {
            log.warn("Praxis control '{}' failed for cell {} (process {}): {}",
                praxisOp, cellId, result.praxisProcessId(), controlErr.getMessage());
          }
        }
      }
    }

    return records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
  }

  /** Re-dispatches any cells in the active wave that have no linked Praxis process yet. */
  public ObjectNode dispatchPendingWaveCells(
      long owner, PraxisIdentity.Principal principal, String enclaveRaw, UUID deploymentId) {
    String enclave = requireEnclave(enclaveRaw);
    JsonNode run = records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
    int waveIdx = run.path("current_wave_index").asInt(0);
    String repo = run.path("repo").asText("");
    String pool = run.path("selected_pool").asText(LOCAL_POOL);
    int maxTurns = clampMaxTurns(run.path("max_turns").asInt(DEFAULT_MAX_TURNS));
    String retryNonce = "r" + Instant.now().toEpochMilli();

    List<DispatchedCell> pending = new ArrayList<>();
    for (JsonNode c : run.path("cells")) {
      if (c.path("wave_index").asInt(-1) != waveIdx) continue;
      String status = c.path("status").asText("");
      String procId = c.path("praxis_process_id").asText("");
      if (procId.isBlank() && ("running".equals(status) || "failed".equals(status) || "queued".equals(status))) {
        UUID cellId = UUID.fromString(c.path("cell_id").asText());
        List<String> files = new ArrayList<>();
        c.path("predicted_files_json").forEach(f -> files.add(f.asText()));
        pending.add(new DispatchedCell(cellId, new PlannedCell(
            c.path("package_id").asText(),
            c.path("wbs_code").asText(),
            c.path("package_title").asText(),
            waveIdx, 0, false, "", files,
            c.path("worktree_branch").asText(),
            c.path("parent_branch").asText(),
            List.of(), List.of()), deploymentId));
      }
    }

    if (praxisRuns != null && praxisRuns.configured() && principal != null) {
      for (DispatchedCell item : pending) {
        records.inside(enclave, () -> {
          jdbc.update(
              "update swe_deployment_cells set status='running', current_stage='edit', "
                  + "started_at=coalesce(started_at, clock_timestamp()), updated_at=clock_timestamp() "
                  + "where cell_id=? and deployment_id=? and owner_id=?",
              item.cellId(), deploymentId, owner);
          return null;
        });
        dispatchCellToPraxis(owner, enclave, repo, pool, maxTurns, principal, item, retryNonce);
      }
    }
    return records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
  }

  // ----------------------------------------------------------- advance wave

  public ObjectNode advanceWave(long owner, PraxisIdentity.Principal principal, String enclaveRaw, UUID deploymentId) {
    return advance(owner, principal, requireEnclave(enclaveRaw), deploymentId, false);
  }

  /**
   * Keeps every open run going. First it repairs the cells of the current wave, see {@link #tendCells}. Then it starts
   * the next wave of an {@code auto_on_green} run whose current wave is finished: each of its cells has a pull request
   * or is merged. A sweep rather than a finish hook, so that a restart, a pull request opened by hand and a quota that
   * recovers are all noticed.
   */
  @Scheduled(fixedDelayString = "${modulo.swe.auto-advance-ms:60000}", initialDelayString = "${modulo.swe.auto-advance-ms:60000}")
  public void advanceFinishedWaves() {
    if (praxisRuns == null || !praxisRuns.configured()) return;
    for (String enclave : EnclaveRecords.ENCLAVES) {
      try {
        List<JsonNode> runs = asSystem(enclave, () -> jdbc.queryForList(
            "select jsonb_build_object('owner_id', owner_id, 'deployment_id', deployment_id, 'mode', wave_handoff_mode)::text "
                + "from swe_deployment_runs where custody_tier=? and status not in ('completed','aborted')",
            String.class, enclave).stream().map(records::read).toList());
        for (JsonNode run : runs) {
          UUID deploymentId = UUID.fromString(run.path("deployment_id").asText());
          try {
            tendCells(run.path("owner_id").asLong(), enclave, deploymentId);
            if (!AUTOMATIC.equals(run.path("mode").asText())) continue;
            advanceIfFinished(run.path("owner_id").asLong(), enclave, deploymentId);
          } catch (RuntimeException err) {
            log.warn("Could not auto-advance SWE deployment {}: {}", deploymentId, err.getMessage());
          }
        }
      } catch (RuntimeException err) {
        log.warn("Could not scan SWE deployments to auto-advance in {}: {}", enclave, err.getMessage());
      }
    }
  }

  /**
   * Repairs what would stop a run without anyone noticing. In every run: a process that ended while Modulo did not
   * listen. In an automatic run also: a cell that failed, never started, waits for quota that is back, or ended without
   * a pull request. What the user paused, aborted or cancelled stays as it is.
   */
  void tendCells(long owner, String enclave, UUID deploymentId) {
    JsonNode run = asSystem(enclave, () -> loadRun(owner, enclave, deploymentId));
    boolean auto = AUTOMATIC.equals(run.path("wave_handoff_mode").asText());
    for (JsonNode cell : run.path("cells")) {
      if (cell.path("wave_index").asInt(-1) != run.path("current_wave_index").asInt()) continue;
      try {
        switch (cell.path("status").asText()) {
          case "running", "verifying" -> followCell(owner, enclave, run, cell, auto);
          case "failed" -> {
            if (auto) retryCell(owner, enclave, run, cell);
          }
          case "quota_parked" -> {
            if (auto && !quotaShort(owner, run) && claim(owner, enclave, run, cell, "quota_recovered", "")) {
              dispatchAgain(owner, enclave, run, cell);
            }
          }
          case "pr_ready" -> {
            if (auto) missPullRequest(owner, enclave, run, cell);
          }
          default -> { }
        }
      } catch (RuntimeException err) {
        log.warn("Could not tend SWE wave cell {}: {}", cell.path("cell_id").asText(), err.getMessage());
      }
    }
  }

  private void followCell(long owner, String enclave, JsonNode run, JsonNode cell, boolean auto) {
    String processId = cell.path("praxis_process_id").asText("");
    if (processId.isBlank()) {
      if (auto && quietFor(cell, START_GRACE) && claim(owner, enclave, run, cell, "auto_retry", "never_started")) {
        dispatchAgain(owner, enclave, run, cell);
      }
      return;
    }
    if (cellHook == null || !quietFor(cell, SETTLE)) return;
    JsonNode process = praxisRuns.inspect(processId, PraxisIdentity.of(owner));
    String state = process.path("state").asText();
    if ("failed".equals(state) || "cancelled".equals(state)) {
      cellHook.onFailed(owner, processId, process);
    } else if ("completed".equals(state) && !"request_changes".equals(lastAction(cell))) {
      // After "request changes" the earlier result no longer counts.
      cellHook.onFinished(owner, processId, process);
    }
  }

  private void retryCell(long owner, String enclave, JsonNode run, JsonNode cell) {
    int used = automaticRetries(cell);
    if (used >= RETRY_AFTER.size()) {
      if (!"gave_up".equals(lastAction(cell))) {
        addNote(owner, enclave, cell, "gave_up", "Failed " + (used + 1) + " times. Retry it by hand once the cause is fixed.");
      }
      return;
    }
    if (!quietFor(cell, RETRY_AFTER.get(used)) || quotaShort(owner, run)) return;
    PraxisIdentity.Principal user = PraxisIdentity.of(owner);
    String processId = cell.path("praxis_process_id").asText("");
    String why = "Attempt " + (used + 2) + " of " + (RETRY_AFTER.size() + 1);
    JsonNode process = null;
    if (!processId.isBlank()) {
      try {
        process = praxisRuns.inspect(processId, user); // an unreachable Praxis ends this sweep, not an attempt
      } catch (PraxisException gone) {
        if (gone.status() != 404) throw gone;
      }
    }
    String state = process == null ? "" : process.path("state").asText();
    switch (state) {
      case "cancelled" -> { return; }
      case "completed" -> {
        if (!"no_pull_request".equals(lastAction(cell))) {
          if (cellHook != null) cellHook.onFinished(owner, processId, process);
          return;
        }
      }
      case "", "failed" -> { }
      default -> { // it runs again already, started by someone else
        claim(owner, enclave, run, cell, "already_running", "");
        return;
      }
    }
    if (!claim(owner, enclave, run, cell, "auto_retry", why)) return;
    if ("failed".equals(state)) {
      try {
        praxisRuns.control(processId, process.path("attempt_id").asText(), "retry", user);
        return;
      } catch (RuntimeException refused) {
        log.info("Praxis does not retry process {} ({}), starting a new one", processId, refused.getMessage());
      }
    }
    dispatchAgain(owner, enclave, run, cell);
  }

  /** The agent said it was done, but there is nothing to review. */
  private void missPullRequest(long owner, String enclave, JsonNode run, JsonNode cell) {
    if (cell.hasNonNull("pr_number") || !"internal_eng".equals(enclave) || !quietFor(cell, PULL_GRACE)) return;
    if (findPullRequest(run, cell) != null) return; // advanceIfFinished records it
    asSystem(enclave, () -> markCellFailed(jdbc, records, owner, enclave, UUID.fromString(run.path("deployment_id").asText()),
        UUID.fromString(cell.path("cell_id").asText()), cell.path("praxis_process_id").asText(""), "pr_ready",
        "no_pull_request", "The agent finished without a pull request."));
  }

  private Integer findPullRequest(JsonNode run, JsonNode cell) {
    Instant since = cell.hasNonNull("started_at")
        ? java.time.OffsetDateTime.parse(cell.path("started_at").asText()).toInstant() : null;
    return github.pullOfBranch(run.path("repo").asText(), pushedBranch(cell.path("worktree_branch").asText()), since);
  }

  /**
   * Takes a cell for a new attempt. False when it, its wave or the mode of its run changed since it was read, so a click
   * of the user always wins over the sweep.
   */
  private boolean claim(long owner, String enclave, JsonNode run, JsonNode cell, String action, String note) {
    UUID deploymentId = UUID.fromString(run.path("deployment_id").asText());
    return asSystem(enclave, () -> {
      records.lock(owner);
      int taken = jdbc.update(
          "update swe_deployment_cells c set status='running', current_stage='edit', parked_until_utc=null, finished_at=null, "
              + "started_at=coalesce(c.started_at, clock_timestamp()), updated_at=clock_timestamp(), "
              + "steering_notes_json=c.steering_notes_json || jsonb_build_array(jsonb_build_object('at', ?::text, 'action', ?::text, 'note', ?::text)) "
              + "from swe_deployment_runs r where c.cell_id=?::uuid and c.owner_id=? and c.status=? and c.updated_at=?::timestamptz "
              + "and r.deployment_id=c.deployment_id and r.wave_handoff_mode='auto_on_green' and r.status not in ('completed','aborted') "
              + "and r.current_wave_index=c.wave_index",
          Instant.now().toString(), action, note, cell.path("cell_id").asText(), owner, cell.path("status").asText(),
          cell.path("updated_at").asText());
      if (taken == 0) return false;
      transitionPackageInProgress(owner, enclave, UUID.fromString(cell.path("package_id").asText()),
          "Automatic run " + deploymentId + ": " + action);
      reconcileRunStatus(owner, enclave, deploymentId);
      log.info("SWE wave cell {} (WBS {}): {} {}", cell.path("cell_id").asText(), cell.path("wbs_code").asText(), action, note);
      return true;
    });
  }

  private void addNote(long owner, String enclave, JsonNode cell, String action, String note) {
    asSystem(enclave, () -> jdbc.update(
        "update swe_deployment_cells set steering_notes_json=steering_notes_json || "
            + "jsonb_build_array(jsonb_build_object('at', ?::text, 'action', ?::text, 'note', ?::text)) "
            + "where cell_id=?::uuid and owner_id=? and updated_at=?::timestamptz",
        Instant.now().toString(), action, note, cell.path("cell_id").asText(), owner, cell.path("updated_at").asText()));
  }

  private void dispatchAgain(long owner, String enclave, JsonNode run, JsonNode cell) {
    List<String> files = new ArrayList<>();
    cell.path("predicted_files_json").forEach(f -> files.add(f.asText()));
    dispatchCellToPraxis(owner, enclave, run.path("repo").asText(), run.path("selected_pool").asText(LOCAL_POOL),
        clampMaxTurns(run.path("max_turns").asInt(DEFAULT_MAX_TURNS)), PraxisIdentity.of(owner),
        new DispatchedCell(UUID.fromString(cell.path("cell_id").asText()), new PlannedCell(
            cell.path("package_id").asText(), cell.path("wbs_code").asText(), cell.path("package_title").asText(),
            cell.path("wave_index").asInt(0), 0, false, "", files, cell.path("worktree_branch").asText(),
            cell.path("parent_branch").asText(), List.of(), List.of()), UUID.fromString(run.path("deployment_id").asText())),
        "auto" + Instant.now().toEpochMilli());
  }

  private boolean quotaShort(long owner, JsonNode run) {
    String pool = run.path("selected_pool").asText(LOCAL_POOL);
    return !LOCAL_POOL.equals(pool) && isCloudQuotaAtOrBelowFloor(fetchQuota(PraxisIdentity.of(owner)), pool);
  }

  private static boolean quietFor(JsonNode cell, Duration time) {
    return java.time.OffsetDateTime.parse(cell.path("updated_at").asText()).toInstant().plus(time).isBefore(Instant.now());
  }

  private static String lastAction(JsonNode cell) {
    JsonNode notes = cell.path("steering_notes_json");
    for (int i = notes.size() - 1; i >= 0; i--) {
      String action = notes.get(i).path("action").asText();
      if (!"inject_note".equals(action)) return action;
    }
    return "";
  }

  /** Automatic attempts since the user last acted on the cell: a retry by hand starts the count again. */
  static int automaticRetries(JsonNode cell) {
    int used = 0;
    for (JsonNode note : cell.path("steering_notes_json")) {
      String action = note.path("action").asText();
      if ("auto_retry".equals(action)) used++;
      else if (STEER_ACTIONS.contains(action) && !"inject_note".equals(action)) used = 0;
    }
    return used;
  }

  void advanceIfFinished(long owner, String enclave, UUID deploymentId) {
    JsonNode run = asSystem(enclave, () -> loadRun(owner, enclave, deploymentId));
    int wave = run.path("current_wave_index").asInt();
    for (JsonNode cell : run.path("cells")) {
      if (cell.path("wave_index").asInt(-1) != wave || "merged".equals(cell.path("status").asText())) continue;
      if (!"pr_ready".equals(cell.path("status").asText())) return;
      if (cell.hasNonNull("pr_number")) continue;
      // Only the open enclave may ask GitHub; the names of branches stay inside the others.
      if (!"internal_eng".equals(enclave)) return;
      Integer number = findPullRequest(run, cell);
      if (number == null) return;
      asSystem(enclave, () -> jdbc.update(
          "update swe_deployment_cells set pr_number=?, updated_at=clock_timestamp() where cell_id=? and owner_id=? and pr_number is null",
          number, UUID.fromString(cell.path("cell_id").asText()), owner));
    }
    advance(owner, PraxisIdentity.of(owner), enclave, deploymentId, true);
  }

  /** Changes how a run goes from wave to wave. The approval named the old mode, so the new one is signed as well. */
  public ObjectNode setHandoff(long owner, String enclaveRaw, UUID deploymentId, String mode) {
    String enclave = requireEnclave(enclaveRaw);
    if (mode == null || !HANDOFF_MODES.contains(mode)) throw new SweProblem(400, "invalid_wave_handoff_mode");
    return records.inside(enclave, () -> {
      records.lock(owner);
      JsonNode run = loadRun(owner, enclave, deploymentId);
      if (mode.equals(run.path("wave_handoff_mode").asText())) return (ObjectNode) run;
      Receipt receipt = recordApprovalReceipt(
          owner, enclave, deploymentId, "-handoff-" + Instant.now().toEpochMilli(), run.path("repo").asText(),
          run.path("plan_id").asText(), run.path("capsule_sha256").asText(), run.path("base_commit_sha").asText(),
          run.path("selected_pool").asText(), mode, "Wave handoff changed");
      jdbc.update(
          "update swe_deployment_runs set wave_handoff_mode=?, approval_receipt_id=?, approval_signature=?, "
              + "updated_at=clock_timestamp() where deployment_id=? and owner_id=?",
          mode, receipt.receiptId(), receipt.signature(), deploymentId, owner);
      return loadRun(owner, enclave, deploymentId);
    });
  }

  /** Outside a request there is no current owner, so the statements themselves name it. */
  private <T> T asSystem(String enclave, java.util.function.Supplier<T> work) {
    return records.inside(enclave, () -> {
      jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
      return work.get();
    });
  }

  private ObjectNode advance(
      long owner, PraxisIdentity.Principal principal, String enclave, UUID deploymentId, boolean auto) {
    JsonNode runMeta = auto ? asSystem(enclave, () -> loadRun(owner, enclave, deploymentId))
        : records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
    String pool = runMeta.path("selected_pool").asText(LOCAL_POOL);
    String repo = runMeta.path("repo").asText("");
    JsonNode quota = LOCAL_POOL.equals(pool) ? null : fetchQuota(principal);
    boolean quotaParked = !LOCAL_POOL.equals(pool) && isCloudQuotaAtOrBelowFloor(quota, pool);
    // An automatic run waits here and the next sweep asks again.
    if (auto && quotaParked) return (ObjectNode) runMeta;

    List<DispatchedCell> activated = records.inside(enclave, () -> {
      if (auto) jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
      records.lock(owner);
      Integer currentWave = jdbc.queryForObject(
          "select current_wave_index from swe_deployment_runs where deployment_id=? and owner_id=? and custody_tier=?",
          Integer.class, deploymentId, owner, enclave);
      if (currentWave == null) throw new SweProblem(404, "not_found");
      int nextWave = currentWave + 1;
      if (auto) {
        // Asked again under the lock: someone may have advanced, steered or switched the run since.
        Boolean finished = jdbc.queryForObject(
            "select r.wave_handoff_mode='auto_on_green' and r.status not in ('completed','aborted') and not exists ("
                + "select 1 from swe_deployment_cells c where c.deployment_id=r.deployment_id and c.wave_index=r.current_wave_index "
                + "and not (c.status='merged' or (c.status='pr_ready' and c.pr_number is not null))) "
                + "from swe_deployment_runs r where r.deployment_id=? and r.owner_id=?",
            Boolean.class, deploymentId, owner);
        if (!Boolean.TRUE.equals(finished)) return List.<DispatchedCell>of();
        log.info("Wave {} of SWE deployment {} is finished, advancing", currentWave, deploymentId);
      }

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

    int maxTurns = clampMaxTurns(runMeta.path("max_turns").asInt(DEFAULT_MAX_TURNS));
    if (!quotaParked && praxisRuns != null && praxisRuns.configured() && principal != null) {
      for (DispatchedCell cell : activated) {
        dispatchCellToPraxis(owner, enclave, repo, pool, maxTurns, principal, cell, null);
      }
    }

    return auto ? asSystem(enclave, () -> loadRun(owner, enclave, deploymentId))
        : records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
  }

  // ---------------------------------------------------------------- helpers

  /**
   * One-shot startup recovery: dispatches any active Wave cells left in {@code running} without a
   * linked {@code praxis_process_id} (e.g. after a crash or prior dispatch failure). Idempotent:
   * each cell immediately gets either a {@code praxis_process_id} or transitions to {@code failed}.
   */
  @EventListener(ApplicationReadyEvent.class)
  public void recoverUnstartedRunningCells() {
    if (praxisRuns == null || !praxisRuns.configured()) return;
    String retryNonce = "boot" + Instant.now().toEpochMilli();
    for (String enclave : EnclaveRecords.ENCLAVES) {
      List<JsonNode> stalled;
      try {
        stalled = records.inside(enclave, () -> {
          jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
          return jdbc.queryForList(
              "select jsonb_build_object("
                  + "'owner_id', c.owner_id, "
                  + "'deployment_id', c.deployment_id, "
                  + "'cell_id', c.cell_id, "
                  + "'package_id', c.package_id, "
                  + "'wbs_code', c.wbs_code, "
                  + "'package_title', c.package_title, "
                  + "'wave_index', c.wave_index, "
                  + "'worktree_branch', c.worktree_branch, "
                  + "'parent_branch', c.parent_branch, "
                  + "'predicted_files', c.predicted_files_json, "
                  + "'repo', r.repo, "
                  + "'pool', r.selected_pool, "
                  + "'max_turns', r.max_turns"
                  + ")::text "
                  + "from swe_deployment_cells c "
                  + "join swe_deployment_runs r on r.deployment_id = c.deployment_id "
                  + "where c.custody_tier=? and c.status='running' and c.praxis_process_id is null "
                  + "and r.status='running'",
              String.class, enclave).stream().map(records::read).toList();
        });
      } catch (RuntimeException err) {
        log.warn("Could not scan stalled SWE wave cells in {}: {}", enclave, err.getMessage());
        continue;
      }
      if (stalled.isEmpty()) continue;
      log.info("Recovering {} unstarted SWE wave cell(s) in enclave {}", stalled.size(), enclave);
      for (JsonNode row : stalled) {
        long owner = row.path("owner_id").asLong();
        UUID depId = UUID.fromString(row.path("deployment_id").asText());
        UUID cellId = UUID.fromString(row.path("cell_id").asText());
        List<String> files = new ArrayList<>();
        row.path("predicted_files").forEach(f -> files.add(f.asText()));
        DispatchedCell item = new DispatchedCell(cellId, new PlannedCell(
            row.path("package_id").asText(),
            row.path("wbs_code").asText(),
            row.path("package_title").asText(),
            row.path("wave_index").asInt(0), 0, false, "", files,
            row.path("worktree_branch").asText(),
            row.path("parent_branch").asText(),
            List.of(), List.of()), depId);
        dispatchCellToPraxis(
            owner, enclave, row.path("repo").asText(), row.path("pool").asText(LOCAL_POOL),
            clampMaxTurns(row.path("max_turns").asInt(DEFAULT_MAX_TURNS)),
            PraxisIdentity.of(owner), item, retryNonce);
      }
    }
  }

  private void dispatchSingleCellById(
      long owner, String enclave, UUID deploymentId, UUID cellId, PraxisIdentity.Principal principal, String retryNonce) {
    JsonNode run = records.inside(enclave, () -> loadRun(owner, enclave, deploymentId));
    String repo = run.path("repo").asText("");
    String pool = run.path("selected_pool").asText(LOCAL_POOL);
    int maxTurns = clampMaxTurns(run.path("max_turns").asInt(DEFAULT_MAX_TURNS));
    for (JsonNode c : run.path("cells")) {
      if (cellId.toString().equals(c.path("cell_id").asText())) {
        List<String> files = new ArrayList<>();
        c.path("predicted_files_json").forEach(f -> files.add(f.asText()));
        DispatchedCell item = new DispatchedCell(cellId, new PlannedCell(
            c.path("package_id").asText(),
            c.path("wbs_code").asText(),
            c.path("package_title").asText(),
            c.path("wave_index").asInt(0), 0, false, "", files,
            c.path("worktree_branch").asText(),
            c.path("parent_branch").asText(),
            List.of(), List.of()), deploymentId);
        dispatchCellToPraxis(owner, enclave, repo, pool, maxTurns, principal, item, retryNonce);
        return;
      }
    }
  }

  /** Agents may only push below {@code agent/}. */
  static String pushedBranch(String branch) {
    return branch.startsWith("agent/") ? branch : "agent/" + branch.replace('/', '-');
  }

  ObjectNode buildPraxisCellSpec(
      String enclave, String repo, String pool, int maxTurns, PlannedCell cell, JsonNode pkgRow) {
    String changeSlug = pkgRow != null ? SweWavePartitioner.changeId(pkgRow) : cell.worktreeBranch().replaceAll("^agent/", "");
    String branch = cell.worktreeBranch();
    // A stacked cell builds on the branch its parent was pushed as, not on the name in the plan.
    String parentBranch = cell.parentBranch() == null || cell.parentBranch().isBlank() ? "main"
        : cell.parentBranch().startsWith("stack/") ? pushedBranch(cell.parentBranch()) : cell.parentBranch();
    String pushBranch = pushedBranch(branch);

    ObjectNode spec = json.createObjectNode();
    spec.put("executor", "harness");
    spec.put("objective",
        "Implement WBS " + cell.wbsCode() + " (" + cell.title() + ") in " + repo + ".\n\n"
            + "Work package " + cell.wbsCode() + " of " + repo + ". The input \"spec\" is its specification.\n"
            + "Implement it completely with unit/regression tests. Name each requirement as "
            + changeSlug + "/REQ-… in a comment of the test that checks it.\n"
            + "Work on branch " + pushBranch + " (based on " + parentBranch + "), open a pull request, and do not merge it.\n"
            + "If that branch is already on the remote, an earlier attempt pushed it: continue from it and use its pull request.\n"
            + "Predicted touch-set: " + String.join(", ", cell.predictedFiles()) + ".\n"
            + "Answer with the PR URL, verification results, and mutant kill rate if measured.");

    ObjectNode inputs = spec.putObject("inputs");
    inputs.put("spec", renderPackageSpec(cell, pkgRow));
    inputs.put("answer",
        "Give the complete implementation summary, PR URL (e.g. https://github.com/" + repo
            + "/pull/NNN), tests executed, and any verification metrics as your final answer.");

    ObjectNode metadata = spec.putObject("metadata");
    ObjectNode moduloMeta = metadata.putObject("modulo");
    moduloMeta.put("source", "modulo");
    moduloMeta.put("package_id", cell.packageId());
    moduloMeta.put("wbs_code", cell.wbsCode());

    ObjectNode harnessMeta = metadata.putObject("harness");
    harnessMeta.put("enclave", enclave);
    String praxisPool = canonicalPraxisPool(enclave, pool);
    if (praxisPool != null) {
      harnessMeta.put("pool", praxisPool);
    }
    harnessMeta.put("max_turns", maxTurns);
    harnessMeta.put("branch", pushBranch);
    harnessMeta.put("parent_branch", parentBranch);

    // Grant repository/network/secret capabilities only in internal_eng (DEPLOY-INV-05: zero egress in TLP:RED)
    if ("internal_eng".equals(enclave) && praxisProperties != null) {
      ArrayNode capabilities = json.createArrayNode();
      if (praxisProperties.isTaskNetwork()) {
        capabilities.addObject().put("resource", "network").put("scope", "*").putArray("actions").add("connect");
      }
      for (String tool : praxisProperties.getTaskTools()) {
        capabilities.addObject().put("resource", "executor").put("scope", "mcp:" + tool).putArray("actions").add("execute");
      }
      for (String secret : praxisProperties.getTaskSecrets()) {
        capabilities.addObject().put("resource", "secret").put("scope", secret).putArray("actions").add("read");
      }
      if (!capabilities.isEmpty()) {
        spec.set("capabilities", capabilities);
      }
      if (praxisProperties.getTaskHint() != null && !praxisProperties.getTaskHint().isBlank()) {
        inputs.put("access", praxisProperties.getTaskHint());
      }
    }
    return spec;
  }

  private static String renderPackageSpec(PlannedCell cell, JsonNode pkg) {
    StringBuilder sb = new StringBuilder();
    sb.append("# ").append(cell.title()).append("\n\n");
    sb.append("Work package: ").append(cell.wbsCode()).append("\n");
    if (pkg != null) {
      String capsule = pkg.path("change_capsule_id").asText("").trim();
      if (!capsule.isEmpty()) sb.append("Change: ").append(capsule).append("\n");
      String comp = pkg.path("pbs_component_ref").asText("").trim();
      if (!comp.isEmpty()) sb.append("Component: ").append(comp).append("\n");
      String rel = pkg.path("release_slice").asText("").trim();
      if (!rel.isEmpty()) sb.append("Release: ").append(rel).append("\n");
      JsonNode clauses = pkg.path("acceptance_ears_json");
      if (clauses.isArray() && !clauses.isEmpty()) {
        sb.append("\n## Requirements\n\n");
        for (JsonNode c : clauses) {
          sb.append("- **").append(c.path("id").asText("REQ")).append("**: ")
              .append(c.path("text").asText("")).append("\n");
        }
      }
      String pre = pkg.path("preconditions").asText("").trim();
      if (!pre.isEmpty()) sb.append("\n## Preconditions\n\n").append(pre).append("\n");
      String oos = pkg.path("out_of_scope").asText("").trim();
      if (!oos.isEmpty()) sb.append("\n## Out of scope\n\n").append(oos).append("\n");
      String design = pkg.path("design_note").asText("").trim();
      if (!design.isEmpty()) sb.append("\n## Design\n\n").append(design).append("\n");
    }
    return sb.toString();
  }

  private void dispatchCellToPraxis(
      long owner, String enclave, String repo, String pool, int maxTurns,
      PraxisIdentity.Principal principal, DispatchedCell item, String retryNonce) {
    try {
      JsonNode pkgRow = records.inside(enclave, () -> {
        jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
        List<String> rows = jdbc.queryForList(
            "select to_jsonb(t)::text from swe_wbs_packages t where owner_id=? and custody_tier=? and package_id=?",
            String.class, owner, enclave, UUID.fromString(item.cell().packageId()));
        return rows.isEmpty() ? null : records.read(rows.get(0));
      });
      ObjectNode spec = buildPraxisCellSpec(enclave, repo, pool, maxTurns, item.cell(), pkgRow);
      spec.withObject("/metadata").withObject("/modulo")
          .put("deployment_id", item.deploymentId().toString())
          .put("cell_id", item.cellId().toString());
      String key = "swe-wave:" + item.deploymentId() + ":" + item.cellId()
          + (retryNonce == null || retryNonce.isBlank() ? "" : ":" + retryNonce);
      JsonNode receipt = praxisRuns.start(spec, key, principal);
      String processId = receipt.path("process_id").asText("");
      if (!processId.isBlank()) {
        records.inside(enclave, () -> {
          jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
          jdbc.update(
              "update swe_deployment_cells set praxis_process_id=?, status='running', current_stage='edit', "
                  + "updated_at=clock_timestamp() where cell_id=? and owner_id=?",
              processId, item.cellId(), owner);
          reconcileRunStatus(owner, enclave, item.deploymentId());
          return null;
        });
        log.info("Dispatched SWE wave cell {} (WBS {}) to Praxis process {}",
            item.cellId(), item.cell().wbsCode(), processId);
      }
    } catch (RuntimeException dispatchErr) {
      String msg = dispatchErr.getMessage() == null ? dispatchErr.getClass().getSimpleName() : dispatchErr.getMessage();
      log.warn("Failed to dispatch SWE wave cell {} (WBS {}) to Praxis: {}",
          item.cellId(), item.cell().wbsCode(), msg);
      records.inside(enclave, () -> {
        jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
        List<String> rows = jdbc.queryForList(
            "select steering_notes_json::text from swe_deployment_cells where cell_id=? and owner_id=?",
            String.class, item.cellId(), owner);
        ArrayNode notes = (!rows.isEmpty() && rows.get(0) != null)
            ? (ArrayNode) records.read(rows.get(0)) : json.createArrayNode();
        notes.addObject()
            .put("at", Instant.now().toString())
            .put("action", "dispatch_failed")
            .put("note", msg.length() > 500 ? msg.substring(0, 500) : msg);
        jdbc.update(
            "update swe_deployment_cells set status='failed', steering_notes_json=?::jsonb, "
                + "updated_at=clock_timestamp() where cell_id=? and owner_id=?",
            notes.toString(), item.cellId(), owner);
        reconcileRunStatus(owner, enclave, item.deploymentId());
        return null;
      });
    }
  }

  /**
   * Shows a cell whose Praxis process ended without a result as failed, with the reason in its steering log. Only the
   * process the cell is linked to now may do so, and only from one of the statuses {@code from}. Call inside the enclave.
   */
  static boolean markCellFailed(
      JdbcTemplate jdbc, EnclaveRecords records, long owner, String enclave, UUID deploymentId, UUID cellId,
      String processId, String from, String action, String reason) {
    List<String> rows = jdbc.queryForList(
        "select steering_notes_json::text from swe_deployment_cells where owner_id=? and custody_tier=? "
            + "and deployment_id=? and cell_id=? and praxis_process_id=? and status=any(string_to_array(?, ',')) for update",
        String.class, owner, enclave, deploymentId, cellId, processId, from);
    if (rows.isEmpty()) return false;
    String note = reason == null ? "" : reason;
    ArrayNode notes = (ArrayNode) records.read(rows.get(0));
    notes.addObject()
        .put("at", Instant.now().toString())
        .put("action", action)
        .put("note", note.length() > 500 ? note.substring(0, 500) : note);
    jdbc.update(
        "update swe_deployment_cells set status='failed', steering_notes_json=?::jsonb, updated_at=clock_timestamp() "
            + "where cell_id=? and deployment_id=? and owner_id=?",
        notes.toString(), cellId, deploymentId, owner);
    reconcileRunStatus(jdbc, owner, enclave, deploymentId);
    return true;
  }

  private void reconcileRunStatus(long owner, String enclave, UUID deploymentId) {
    reconcileRunStatus(jdbc, owner, enclave, deploymentId);
  }

  private static void reconcileRunStatus(JdbcTemplate jdbc, long owner, String enclave, UUID deploymentId) {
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
      String receiptSuffix,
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
    String receiptId = "swe-deploy-" + deploymentId.toString().substring(0, 12) + receiptSuffix;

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

  /** Maps Modulo UI pool choices onto live Praxis QuotaGovernor pool IDs (null = auto waterfall). */
  static String canonicalPraxisPool(String enclave, String pool) {
    if (TLP_RED_ENCLAVES.contains(enclave)) return LOCAL_POOL;
    if (pool == null) return null;
    return switch (pool.trim().toLowerCase()) {
      case "", "auto", "auto_waterfall" -> null;
      case "gemini", "ultra_gemini" -> "ultra_gemini";
      case "claude", "claude_max" -> "claude_max";
      case "codex", "ultra_partner" -> "ultra_partner";
      case "local_llama" -> LOCAL_POOL;
      default -> pool.trim();
    };
  }

  private static double remainingPercent(JsonNode poolNode) {
    if (poolNode.has("remaining_5h_pct") || poolNode.has("remaining_weekly_pct")) {
      double minRem = 100.0;
      if (poolNode.hasNonNull("remaining_5h_pct")) minRem = Math.min(minRem, poolNode.path("remaining_5h_pct").asDouble(100.0));
      if (poolNode.hasNonNull("remaining_weekly_pct")) minRem = Math.min(minRem, poolNode.path("remaining_weekly_pct").asDouble(100.0));
      return minRem;
    }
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
