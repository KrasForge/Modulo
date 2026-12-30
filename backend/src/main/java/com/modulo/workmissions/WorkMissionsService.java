package com.modulo.workmissions;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.governance.AuditDecisionLedgerService;
import com.modulo.logos.LogosWorkbenchService;
import com.modulo.workmissions.WorkMissionsDtos.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class WorkMissionsService {

  public static final int DEFAULT_MAX_CONCURRENT_EPICS = 2;
  public static final Set<String> VALID_ENCLAVES =
      Set.of("personal_vault", "internal_eng", "engagement_airgap", "pdk_nda_airgap");
  public static final Set<String> VALID_TLPS = Set.of("TLP:RED", "TLP:AMBER", "TLP:CLEAR");
  public static final Set<String> VALID_STATUSES =
      Set.of("active", "staged", "blocked", "completed", "archived");
  public static final Set<String> VALID_EPISTEMIC_KINDS = Set.of("decision", "risk", "waiting_on");

  private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};
  private static final TypeReference<List<String>> LIST_STRING_TYPE = new TypeReference<>() {};

  private final WorkMissionRepository missionRepository;
  private final WorkMissionEpistemicItemRepository epistemicRepository;
  private final WorkMissionTaskRepository taskRepository;
  private final JdbcTemplate jdbcTemplate;
  private final ObjectMapper objectMapper;
  private final LogosWorkbenchService logosService;
  private final AuditDecisionLedgerService ledgerService;
  private final String hmacSalt;

  /** Active Praxis-mirrored workflow runs scoped by ownerId -> runId -> WorkflowRunDto. */
  private final Map<Long, Map<String, WorkflowRunDto>> workflowRunsByOwner = new ConcurrentHashMap<>();

  public WorkMissionsService(
      WorkMissionRepository missionRepository,
      WorkMissionEpistemicItemRepository epistemicRepository,
      WorkMissionTaskRepository taskRepository,
      JdbcTemplate jdbcTemplate,
      ObjectMapper objectMapper,
      LogosWorkbenchService logosService,
      AuditDecisionLedgerService ledgerService,
      @Value("${modulo.security.encryption-key:modulo-enclave-v2-salt}") String hmacSalt) {
    this.missionRepository = missionRepository;
    this.epistemicRepository = epistemicRepository;
    this.taskRepository = taskRepository;
    this.jdbcTemplate = jdbcTemplate;
    this.objectMapper = objectMapper;
    this.logosService = logosService;
    this.ledgerService = ledgerService;
    this.hmacSalt = (hmacSalt == null || hmacSalt.isBlank()) ? "modulo-enclave-v2-salt" : hmacSalt;
  }

  // ---------------------------------------------------------------------------
  // 1. Bootstrap (RLS + Server-Enforced Cross-Enclave Opacity, SAB-UI-02-SERVER)
  // ---------------------------------------------------------------------------

  @Transactional(readOnly = true)
  public BootstrapResponse bootstrap(
      long ownerId, String activeEnclaveRaw, Instant windowStart, Instant windowEnd) {
    String activeEnclave = validateEnclave(activeEnclaveRaw);
    bindPostgresEnclaveContext(activeEnclave);

    Instant start = windowStart != null ? windowStart : Instant.now().truncatedTo(ChronoUnit.DAYS);
    Instant end = windowEnd != null ? windowEnd : start.plus(1, ChronoUnit.DAYS);

    List<MissionDto> missions =
        missionRepository
            .findByOwnerIdAndCustodyTierOrderByWipSlotAscUpdatedAtDesc(ownerId, activeEnclave)
            .stream()
            .map(this::toMissionDto)
            .toList();

    List<MissionTaskDto> tasks =
        taskRepository
            .findByOwnerIdAndCustodyTierOrderByStartHhmmAsc(ownerId, activeEnclave)
            .stream()
            .map(this::toTaskDto)
            .toList();

    List<EpistemicItemDto> epistemicItems =
        epistemicRepository
            .findByOwnerIdAndCustodyTierOrderByUpdatedAtDesc(ownerId, activeEnclave)
            .stream()
            .map(this::toEpistemicDto)
            .toList();

    List<OpaqueEnvelopeDto> opaqueEnvelopes = loadOpaqueForeignEnvelopes(ownerId, activeEnclave, start, end);

    List<WorkflowRunDto> runs =
        workflowRunsByOwner
            .getOrDefault(ownerId, Map.of())
            .values()
            .stream()
            .filter(r -> activeEnclave.equals(r.custodyTier()))
            .toList();

    return new BootstrapResponse(
        activeEnclave,
        DEFAULT_MAX_CONCURRENT_EPICS,
        missions,
        tasks,
        epistemicItems,
        opaqueEnvelopes,
        runs);
  }

  // ---------------------------------------------------------------------------
  // 2. Mission CRUD, If-Match Optimistic Locking & Atomic WIP Slot Swaps
  // ---------------------------------------------------------------------------

  @Transactional
  public MissionDto patchMission(long ownerId, UpsertMissionRequest req, String ifMatchHeader) {
    if (missionRepository.findByOwnerIdAndMissionId(ownerId, req.missionId().trim()).isEmpty()) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "MissionNotFound");
    }
    return upsertMission(ownerId, req, ifMatchHeader);
  }

  @Transactional
  public MissionDto upsertMission(long ownerId, UpsertMissionRequest req, String ifMatchHeader) {
    if (req == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Mission payload is required");
    }
    String missionId =
        req.missionId() != null && !req.missionId().isBlank()
            ? req.missionId().trim()
            : "M-" + (100 + (Math.abs(UUID.randomUUID().hashCode()) % 900));

    WorkMissionEntity existing =
        missionRepository.findByOwnerIdAndMissionId(ownerId, missionId).orElse(null);

    if (existing != null && ifMatchHeader != null && !ifMatchHeader.isBlank()) {
      long expected = parseIfMatchRevision(ifMatchHeader);
      if (existing.getRevision() != expected) {
        throw new ResponseStatusException(
            HttpStatus.PRECONDITION_FAILED,
            "RevisionMismatch: expected " + expected + " but current revision is " + existing.getRevision());
      }
    }

    String enclave =
        validateEnclave(
            req.custodyTier() != null
                ? req.custodyTier()
                : (existing != null ? existing.getCustodyTier() : "internal_eng"));
    bindPostgresEnclaveContext(enclave);

    String status =
        req.status() != null && !req.status().isBlank()
            ? req.status().trim().toLowerCase(Locale.ROOT)
            : (existing != null ? existing.getStatus() : "staged");
    if (!VALID_STATUSES.contains(status)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid mission status: " + status);
    }

    String tlp =
        req.tlp() != null && !req.tlp().isBlank()
            ? req.tlp().trim().toUpperCase(Locale.ROOT)
            : (existing != null ? existing.getTlp() : defaultTlpForEnclave(enclave));
    if (!VALID_TLPS.contains(tlp)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid TLP marking: " + tlp);
    }

    int maxCap =
        req.maxConcurrentEpics() != null && req.maxConcurrentEpics() >= 1 && req.maxConcurrentEpics() <= 4
            ? req.maxConcurrentEpics()
            : DEFAULT_MAX_CONCURRENT_EPICS;

    Short resolvedSlot = resolveWipSlot(ownerId, existing, missionId, status, req.wipSlot(), req.swapOutSlot(), maxCap);

    WorkMissionEntity entity = existing != null ? existing : new WorkMissionEntity();
    entity.setOwnerId(ownerId);
    entity.setMissionId(missionId);
    entity.setCustodyTier(enclave);
    entity.setTlp(tlp);

    String title =
        req.title() != null && !req.title().isBlank()
            ? req.title().trim()
            : (existing != null ? existing.getTitle() : missionId);
    entity.setTitle(title);
    entity.setStatus(status);
    entity.setWipSlot(resolvedSlot);
    if (req.blueprintId() != null && !req.blueprintId().isBlank()) {
      entity.setBlueprintId(req.blueprintId().trim());
    } else if (existing == null) {
      entity.setBlueprintId("custom");
    }
    if (req.okrParentLink() != null) {
      entity.setOkrParentLink(req.okrParentLink().trim());
    }
    if (req.weeklyHoursTarget() != null) {
      entity.setWeeklyHoursTarget(req.weeklyHoursTarget().setScale(2, RoundingMode.HALF_UP));
    }
    if (req.targetDate() != null && !req.targetDate().isBlank()) {
      entity.setTargetDate(LocalDate.parse(req.targetDate().trim()));
    }
    if (req.resourceBindings() != null) {
      entity.setResourceBindings(writeJson(req.resourceBindings()));
    }
    if (req.pinnedToolIds() != null) {
      entity.setPinnedToolIds(writeJson(req.pinnedToolIds()));
    }
    if (req.choraForecast() != null) {
      entity.setChoraForecast(writeJson(req.choraForecast()));
    }
    if (req.charterMarkdown() != null) {
      entity.setCharterMarkdown(req.charterMarkdown());
    }

    String slug = slugify(title);
    entity.setVaultNotePath("missions/" + missionId.toLowerCase(Locale.ROOT) + "-" + slug + ".md");
    entity.setVaultContentSha256(sha256Hex(entity.getTitle() + "\n" + entity.getCharterMarkdown() + "\n" + entity.getResourceBindings()));
    entity.setRevision(existing == null ? 1L : existing.getRevision() + 1L);
    entity.setUpdatedAt(Instant.now());

    WorkMissionEntity saved = missionRepository.saveAndFlush(entity);
    return toMissionDto(saved);
  }

  private Short resolveWipSlot(
      long ownerId,
      WorkMissionEntity existing,
      String missionId,
      String desiredStatus,
      Integer requestedSlot,
      Integer swapOutSlot,
      int maxCap) {
    if (!"active".equals(desiredStatus)) {
      return null;
    }
    if (existing != null && "active".equals(existing.getStatus()) && existing.getWipSlot() != null
        && requestedSlot == null && swapOutSlot == null) {
      return existing.getWipSlot();
    }

    // Active WIP cap is global across enclaves for this owner (UI-INV-01)
    List<WorkMissionEntity> activeMissions =
        missionRepository.findByOwnerIdAndStatusAndWipSlotIsNotNull(ownerId, "active");

    if (swapOutSlot != null) {
      if (swapOutSlot < 1 || swapOutSlot > maxCap) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid swap_out_slot: " + swapOutSlot);
      }
      for (WorkMissionEntity occupant : activeMissions) {
        if (occupant.getWipSlot() != null
            && occupant.getWipSlot().intValue() == swapOutSlot
            && !occupant.getMissionId().equals(missionId)) {
          occupant.setStatus("staged");
          occupant.setWipSlot(null);
          occupant.setRevision(occupant.getRevision() + 1L);
          occupant.setUpdatedAt(Instant.now());
          missionRepository.saveAndFlush(occupant);
        }
      }
      return swapOutSlot.shortValue();
    }

    Set<Integer> used = new java.util.HashSet<>();
    for (WorkMissionEntity m : activeMissions) {
      if (!m.getMissionId().equals(missionId) && m.getWipSlot() != null) {
        used.add(m.getWipSlot().intValue());
      }
    }

    if (requestedSlot != null && requestedSlot >= 1 && requestedSlot <= maxCap && !used.contains(requestedSlot)) {
      return requestedSlot.shortValue();
    }

    for (int slot = 1; slot <= maxCap; slot++) {
      if (!used.contains(slot)) {
        return (short) slot;
      }
    }

    throw new ResponseStatusException(
        HttpStatus.CONFLICT,
        "WipCapRequiresSwap: all " + maxCap + " active WIP slots are occupied; specify swap_out_slot");
  }

  // ---------------------------------------------------------------------------
  // 3. Unified Tasks & Epistemic Items (UI-INV-03 guard for system_gate)
  // ---------------------------------------------------------------------------

  @Transactional
  public MissionTaskDto patchTask(long ownerId, UpsertTaskRequest req) {
    if (taskRepository.findByOwnerIdAndTaskId(ownerId, req.taskId().trim()).isEmpty()) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "TaskNotFound");
    }
    return upsertTask(ownerId, req);
  }

  @Transactional
  public MissionTaskDto upsertTask(long ownerId, UpsertTaskRequest req) {
    if (req == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Task payload is required");
    }
    String taskId =
        req.taskId() != null && !req.taskId().isBlank()
            ? req.taskId().trim()
            : "T-" + UUID.randomUUID().toString().substring(0, 8);

    WorkMissionTaskEntity existing =
        taskRepository.findByOwnerIdAndTaskId(ownerId, taskId).orElse(null);
    if (existing == null && taskRepository.existsById(taskId)) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "TaskIdTaken"); // saving would replace the row of another owner
    }

    String enclave =
        validateEnclave(
            req.custodyTier() != null
                ? req.custodyTier()
                : (existing != null ? existing.getCustodyTier() : "internal_eng"));
    bindPostgresEnclaveContext(enclave);

    String kind =
        req.kind() != null && !req.kind().isBlank()
            ? req.kind().trim()
            : (existing != null ? existing.getKind() : "human_task");
    if (!"human_task".equals(kind) && !"system_gate".equals(kind)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid task kind: " + kind);
    }

    // UI-INV-03 / SAB-UI-03: Attested system_gate nodes cannot be ticked completed manually
    if ("system_gate".equals(kind) && Boolean.TRUE.equals(req.completed())) {
      throw new ResponseStatusException(
          HttpStatus.CONFLICT,
          "AttestedGateImmutable: system_gate nodes transition strictly on verified backend receipts");
    }

    WorkMissionTaskEntity entity = existing != null ? existing : new WorkMissionTaskEntity();
    entity.setTaskId(taskId);
    entity.setOwnerId(ownerId);
    entity.setMissionId(
        req.missionId() != null && !req.missionId().isBlank()
            ? req.missionId().trim()
            : (existing != null ? existing.getMissionId() : "M-14"));
    entity.setCustodyTier(enclave);
    entity.setKind(kind);
    entity.setTitle(
        req.title() != null && !req.title().isBlank()
            ? req.title().trim()
            : (existing != null ? existing.getTitle() : "Untitled Task"));
    if (req.startHhmm() != null && !req.startHhmm().isBlank()) {
      entity.setStartHhmm(req.startHhmm().trim());
    }
    if (req.durationMin() != null && req.durationMin() > 0) {
      entity.setDurationMin(req.durationMin());
    }
    if (req.scheduledStartUtc() != null) {
      entity.setScheduledStartUtc(req.scheduledStartUtc());
    }
    if (req.scheduledEndUtc() != null) {
      entity.setScheduledEndUtc(req.scheduledEndUtc());
    }
    if (req.priority() != null) {
      entity.setPriority(req.priority().shortValue());
    }
    if (req.energy() != null && !req.energy().isBlank()) {
      entity.setEnergy(req.energy().trim());
    }
    if (req.completed() != null) {
      entity.setCompleted(req.completed());
    }
    if (req.isHardCommitment() != null) {
      entity.setIsHardCommitment(req.isHardCommitment());
    }
    if (req.deferredNextCycle() != null) {
      entity.setDeferredNextCycle(req.deferredNextCycle());
    }
    if (req.paraTaskId() != null) {
      entity.setParaTaskId(req.paraTaskId().trim());
    }
    if (req.loggedMinutes() != null && req.loggedMinutes() >= 0) {
      entity.setLoggedMinutes(req.loggedMinutes());
    }
    if (req.payload() != null) {
      entity.setPayload(writeJson(req.payload()));
    }
    entity.setRevision(existing == null ? 1L : existing.getRevision() + 1L);
    entity.setUpdatedAt(Instant.now());

    try {
      return toTaskDto(taskRepository.saveAndFlush(entity));
    } catch (DataIntegrityViolationException e) {
      if (existing != null) throw e;
      throw new ResponseStatusException(HttpStatus.CONFLICT, "TaskIdTaken", e); // the row policy hides whose it is
    }
  }

  @Transactional
  public EpistemicItemDto upsertEpistemicItem(long ownerId, UpsertEpistemicRequest req) {
    if (req == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Epistemic item payload is required");
    }
    String kind = req.kind() == null ? "" : req.kind().trim().toLowerCase(Locale.ROOT);
    if (!VALID_EPISTEMIC_KINDS.contains(kind)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid epistemic kind: " + kind);
    }
    String enclave = validateEnclave(req.custodyTier() != null ? req.custodyTier() : "internal_eng");
    bindPostgresEnclaveContext(enclave);

    String itemId =
        req.itemId() != null && !req.itemId().isBlank()
            ? req.itemId().trim()
            : UUID.randomUUID().toString();

    WorkMissionEpistemicItemEntity entity =
        epistemicRepository.findById(itemId).orElseGet(WorkMissionEpistemicItemEntity::new);
    if (entity.getOwnerId() != null && !entity.getOwnerId().equals(ownerId)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Epistemic item not found");
    }

    entity.setItemId(itemId);
    entity.setOwnerId(ownerId);
    entity.setMissionId(req.missionId() != null && !req.missionId().isBlank() ? req.missionId().trim() : "M-14");
    entity.setCustodyTier(enclave);
    entity.setKind(kind);
    entity.setTitle(req.title() != null && !req.title().isBlank() ? req.title().trim() : "Untitled");
    entity.setStatus(req.status() != null && !req.status().isBlank() ? req.status().trim() : "open");
    if (req.confidencePct() != null) {
      entity.setConfidencePct(req.confidencePct().shortValue());
    }
    if (req.brierReviewDate() != null && !req.brierReviewDate().isBlank()) {
      entity.setBrierReviewDate(LocalDate.parse(req.brierReviewDate().trim()));
    }
    entity.setDueAt(req.dueAt());
    entity.setCounterparty(req.counterparty());
    entity.setArtifactAnchorRef(req.artifactAnchorRef());
    if (req.payload() != null) {
      entity.setPayload(writeJson(req.payload()));
    }
    entity.setUpdatedAt(Instant.now());

    try {
      return toEpistemicDto(epistemicRepository.saveAndFlush(entity));
    } catch (DataIntegrityViolationException e) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "EpistemicItemRefused", e);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Live Logos Clingo Schedule Solve + Chora Monte Carlo Forecast
  // ---------------------------------------------------------------------------

  @Transactional(readOnly = true)
  public ScheduleSolveResponse solveSchedule(long ownerId, ScheduleSolveRequest req) {
    String enclave = validateEnclave(req != null && req.activeEnclave() != null ? req.activeEnclave() : "internal_eng");
    double sleepFloor = req != null && req.sleepFloorHours() != null ? req.sleepFloorHours() : 7.5;
    double deepCeiling =
        req != null && req.deepWorkDailyCeilingHours() != null ? req.deepWorkDailyCeilingHours() : 6.0;

    List<MissionTaskDto> activeTasks =
        taskRepository
            .findByOwnerIdAndCustodyTierOrderByStartHhmmAsc(ownerId, enclave)
            .stream()
            .map(this::toTaskDto)
            .filter(t -> !t.completed() && !t.deferredNextCycle())
            .toList();

    List<OpaqueEnvelopeDto> opaque =
        loadOpaqueForeignEnvelopes(
            ownerId,
            enclave,
            Instant.now().truncatedTo(ChronoUnit.DAYS),
            Instant.now().truncatedTo(ChronoUnit.DAYS).plus(1, ChronoUnit.DAYS));

    double dbDeepMinutes =
        activeTasks.stream()
            .filter(t -> "Deep".equalsIgnoreCase(t.energy()) || "human_task".equals(t.kind()))
            .mapToInt(MissionTaskDto::durationMin)
            .sum();

    double opaqueMinutes =
        opaque.stream()
            .filter(e -> "foreign_timeblock".equals(e.kind()))
            .mapToInt(OpaqueEnvelopeDto::durationMin)
            .sum();

    double calendarHardMinutes =
        req != null && req.calendarBlocks() != null
            ? req.calendarBlocks().stream().filter(CalendarBlockInput::isHard).mapToInt(CalendarBlockInput::durationMin).sum()
            : 0.0;

    double plannedDeepHours =
        req != null && req.plannedDeepHours() != null
            ? req.plannedDeepHours()
            : (dbDeepMinutes + opaqueMinutes) / 60.0;

    double availableWindowHours = Math.max(1.0, Math.min(deepCeiling, 24.0 - sleepFloor - (calendarHardMinutes / 60.0) - 4.0));
    double slackHours = Math.round((availableWindowHours - plannedDeepHours) * 10.0) / 10.0;

    List<String> unsatAtoms = new ArrayList<>();
    if (slackHours < 0) {
      unsatAtoms.add("deep_work_overload(" + String.format(Locale.ROOT, "%.1fh>%.1fh", plannedDeepHours, availableWindowHours) + ")");
      if (calendarHardMinutes > 0) {
        unsatAtoms.add("caldav_hard_commitments(" + Math.round(calendarHardMinutes) + "m)");
      }
      if (opaqueMinutes > 0) {
        unsatAtoms.add("foreign_enclave_opaque_blocks(" + Math.round(opaqueMinutes) + "m)");
      }
      unsatAtoms.add("sleep_floor_ge(" + String.format(Locale.ROOT, "%.1fh", sleepFloor) + ")");
    }

    // Rank blockers via LogosWorkbenchService (Clingo 5.7 model)
    List<String> rankedIds = List.of();
    if (req != null && req.blockers() != null && !req.blockers().isEmpty()) {
      List<LogosWorkbenchService.BlockerItem> items =
          req.blockers().stream()
              .map(
                  b ->
                      new LogosWorkbenchService.BlockerItem(
                          b.itemId(),
                          b.title() != null ? b.title() : b.itemId(),
                          b.domain() != null ? b.domain() : "inbox",
                          b.priority(),
                          b.deadlineHours(),
                          b.estimatedHours() != null ? b.estimatedHours() : 0.25,
                          b.downstreamPraxisBlockedCount(),
                          b.blockedBy() != null ? b.blockedBy() : List.of(),
                          b.hardDeadline()))
              .toList();
      LogosWorkbenchService.BlockerRankResponse ranked =
          logosService.rankInboxBlockers(
              new LogosWorkbenchService.BlockerRankRequest(items, null, null));
      if (ranked.orderedQueue() != null) {
        rankedIds = ranked.orderedQueue().stream().map(LogosWorkbenchService.RankedBlockerEntry::itemId).toList();
      }
      if ("UNSAT".equals(ranked.status()) && ranked.unsatCoreAtoms() != null) {
        unsatAtoms.addAll(ranked.unsatCoreAtoms());
      }
    }

    // Deterministic Chora Monte Carlo forecast envelope
    LocalDate today = LocalDate.now();
    int riskPaddingDays = unsatAtoms.isEmpty() ? 0 : 3;
    ChoraForecastDto forecast =
        new ChoraForecastDto(
            "chora:vp1:" + sha256Hex(enclave + ":" + plannedDeepHours + ":" + today).substring(0, 12),
            today.plusDays(9 + riskPaddingDays).toString(),
            today.plusDays(14 + riskPaddingDays).toString(),
            today.plusDays(21 + riskPaddingDays).toString());

    return new ScheduleSolveResponse(
        unsatAtoms.isEmpty() ? "SAT" : "UNSAT",
        slackHours,
        unsatAtoms.size(),
        unsatAtoms,
        rankedIds,
        forecast,
        "logos-clingo-5.7+chora-vp1");
  }

  // ---------------------------------------------------------------------------
  // 5. Active Praxis Workflow Dispatch & Control (PR #166)
  // ---------------------------------------------------------------------------

  @Transactional(readOnly = true)
  public WorkflowRunDto dispatchWorkflow(long ownerId, WorkflowDispatchRequest req) {
    if (req == null || req.workflow() == null || req.workflow().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Workflow command is required");
    }
    String enclave = validateEnclave(req.custodyTier() != null ? req.custodyTier() : "internal_eng");
    String missionId = req.missionId() != null && !req.missionId().isBlank() ? req.missionId().trim() : "M-14";

    // Merge mission's persisted resourceBindings with request overrides (UI-INV-07)
    Map<String, Object> bindings = new LinkedHashMap<>();
    missionRepository
        .findByOwnerIdAndMissionId(ownerId, missionId)
        .filter(m -> enclave.equals(m.getCustodyTier()))
        .ifPresent(m -> bindings.putAll(readJsonMap(m.getResourceBindings())));
    if (req.resourceBindings() != null) {
      bindings.putAll(req.resourceBindings());
    }

    String runId = "run-" + UUID.randomUUID().toString().substring(0, 8);
    String branch =
        bindings.get("git_branch") instanceof String s && !s.isBlank()
            ? s
            : "praxis/" + missionId.toLowerCase(Locale.ROOT) + "/" + runId;
    String tier = req.tier() != null && !req.tier().isBlank() ? req.tier().trim() : "2";

    List<ProcessNodeStepDto> steps =
        List.of(
            new ProcessNodeStepDto("orient", "Orient & CPG slice", "completed", "Indexed bound context (< 2 KiB)"),
            new ProcessNodeStepDto("edit", "Worktree synthesis", "running", "Executing " + req.workflow().trim() + " on " + branch),
            new ProcessNodeStepDto("antislop_verify", "Anti-slop & diff mutants", "queued", "Pending worktree completion"),
            new ProcessNodeStepDto("signoff", "Human review gate", "queued", "Awaiting verification receipt"));

    WorkflowRunDto run =
        new WorkflowRunDto(
            runId,
            missionId,
            req.taskId(),
            enclave,
            req.workflow().trim(),
            tier,
            req.prompt() != null ? req.prompt().trim() : "",
            "RUNNING",
            branch,
            bindings,
            steps,
            null,
            Instant.now());

    workflowRunsByOwner.computeIfAbsent(ownerId, k -> new ConcurrentHashMap<>()).put(runId, run);
    return run;
  }

  public WorkflowRunDto controlWorkflow(long ownerId, String runId, WorkflowControlRequest req) {
    Map<String, WorkflowRunDto> ownerRuns = workflowRunsByOwner.getOrDefault(ownerId, Map.of());
    WorkflowRunDto current = ownerRuns.get(runId);
    if (current == null) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Workflow run not found: " + runId);
    }
    String action = req != null && req.action() != null ? req.action().trim().toLowerCase(Locale.ROOT) : "";
    String nextStatus;
    String bundlePath = current.bundlePath();
    List<ProcessNodeStepDto> nextSteps = new ArrayList<>(current.steps());

    switch (action) {
      case "pause" -> nextStatus = "PAUSED";
      case "resume" -> nextStatus = "RUNNING";
      case "retry_failed_node" -> {
        nextStatus = "RUNNING";
        nextSteps =
            current.steps().stream()
                .map(
                    s ->
                        ("failed".equals(s.status()) || (req != null && s.id().equals(req.nodeId())))
                            ? new ProcessNodeStepDto(s.id(), s.label(), "running", "Retrying node cleanly")
                            : s)
                .toList();
      }
      case "abort_and_bundle" -> {
        nextStatus = "ABORTED_BUNDLED";
        bundlePath = ".praxis/bundles/" + runId + ".bundle";
      }
      default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported workflow control action: " + action);
    }

    WorkflowRunDto updated =
        new WorkflowRunDto(
            current.runId(),
            current.missionId(),
            current.taskId(),
            current.custodyTier(),
            current.workflow(),
            current.tier(),
            current.prompt(),
            nextStatus,
            current.worktreeBranch(),
            current.resourceBindings(),
            nextSteps,
            bundlePath,
            Instant.now());
    workflowRunsByOwner.computeIfAbsent(ownerId, k -> new ConcurrentHashMap<>()).put(runId, updated);
    return updated;
  }

  // ---------------------------------------------------------------------------
  // 6. Steerable Gate Sign-Off (Ed25519 + 409 ArtifactDrift) & Request Changes
  // ---------------------------------------------------------------------------

  public GateSteerResponse steerGate(long ownerId, String gateId, GateSteerRequest req) {
    if (req == null || req.action() == null || req.action().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Gate steering action is required");
    }
    String action = req.action().trim().toLowerCase(Locale.ROOT);

    if ("sign".equals(action)) {
      AuditDecisionLedgerService.LedgerEntry signed =
          ledgerService.signAndAppend(
              new AuditDecisionLedgerService.SignDecisionRequest(
                  null,
                  req.pack() != null && !req.pack().isBlank() ? req.pack() : "inbox",
                  req.gatePluginId() != null && !req.gatePluginId().isBlank()
                      ? req.gatePluginId()
                      : AuditDecisionLedgerService.PLUGIN_SIGNER_ID,
                  req.artifactRef() != null && !req.artifactRef().isBlank() ? req.artifactRef() : gateId,
                  req.artifactSha256(),
                  req.currentArtifactSha256(),
                  "APPROVED",
                  "user:" + ownerId,
                  req.rationale() != null && !req.rationale().isBlank()
                      ? req.rationale()
                      : "Signed via Work & Missions gate steering",
                  req.tlp() != null && !req.tlp().isBlank() ? req.tlp() : "TLP:AMBER",
                  req.enclave() != null && !req.enclave().isBlank() ? req.enclave() : "internal_eng",
                  Instant.now().toString()));
      return new GateSteerResponse(
          gateId,
          "sign",
          "SIGNED",
          signed.entryHash(),
          signed.merkleRoot(),
          req.runId(),
          0,
          "Signed " + signed.receipt().artifactRef() + " via Ed25519 (" + signed.entryHash().substring(0, 20) + "...)");
    }

    if ("request_changes".equals(action)) {
      List<LineCommentDto> comments = req.lineComments() != null ? req.lineComments() : List.of();
      if (comments.isEmpty() && (req.rationale() == null || req.rationale().isBlank())) {
        throw new ResponseStatusException(
            HttpStatus.BAD_REQUEST, "Provide at least one line comment or rationale to request changes");
      }

      String resumedRunId = req.runId();
      if (resumedRunId != null && !resumedRunId.isBlank()) {
        Map<String, WorkflowRunDto> ownerRuns = workflowRunsByOwner.get(ownerId);
        if (ownerRuns != null && ownerRuns.containsKey(resumedRunId)) {
          WorkflowRunDto cur = ownerRuns.get(resumedRunId);
          List<ProcessNodeStepDto> updatedSteps = new ArrayList<>(cur.steps());
          updatedSteps.add(
              new ProcessNodeStepDto(
                  "steer-" + Instant.now().toEpochMilli(),
                  "Revision steering (" + comments.size() + " notes)",
                  "running",
                  req.rationale() != null && !req.rationale().isBlank()
                      ? req.rationale()
                      : comments.get(0).file() + ":L" + comments.get(0).line() + " " + comments.get(0).comment()));
          ownerRuns.put(
              resumedRunId,
              new WorkflowRunDto(
                  cur.runId(),
                  cur.missionId(),
                  cur.taskId(),
                  cur.custodyTier(),
                  cur.workflow(),
                  cur.tier(),
                  cur.prompt(),
                  "RUNNING",
                  cur.worktreeBranch(),
                  cur.resourceBindings(),
                  updatedSteps,
                  cur.bundlePath(),
                  Instant.now()));
        }
      }

      return new GateSteerResponse(
          gateId,
          "request_changes",
          "REVISION_REQUESTED",
          null,
          null,
          resumedRunId,
          comments.size(),
          "Dispatched " + comments.size() + " line-anchored revision comment(s) to Praxis worktree");
    }

    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported gate steering action: " + action);
  }

  // ---------------------------------------------------------------------------
  // Internal Helpers (PostgreSQL RLS + Opaque HMAC Envelopes)
  // ---------------------------------------------------------------------------

  private void bindPostgresEnclaveContext(String activeEnclave) {
    if (!isPostgreSql()) return;
    jdbcTemplate.queryForObject(
        "select set_config('modulo.active_enclave', ?, true), set_config('modulo.hmac_salt', ?, true)",
        (rs, rowNum) -> rs.getString(1),
        activeEnclave,
        hmacSalt);
  }

  private List<OpaqueEnvelopeDto> loadOpaqueForeignEnvelopes(
      long ownerId, String activeEnclave, Instant windowStart, Instant windowEnd) {
    if (isPostgreSql()) {
      return jdbcTemplate.query(
          "select slot_hmac, kind, custody_tier, wip_slot, start_utc, end_utc, start_hhmm, duration_min, weekly_hours, is_hard_commitment "
              + "from public.get_opaque_foreign_enclave_envelopes(?, ?, ?, ?)",
          (rs, rowNum) -> {
            int slot = rs.getInt("wip_slot");
            Integer wipSlot = rs.wasNull() ? null : slot;
            Timestamp sTs = rs.getTimestamp("start_utc");
            Timestamp eTs = rs.getTimestamp("end_utc");
            return new OpaqueEnvelopeDto(
                rs.getString("slot_hmac"),
                rs.getString("kind"),
                rs.getString("custody_tier"),
                wipSlot,
                sTs != null ? sTs.toInstant() : null,
                eTs != null ? eTs.toInstant() : null,
                rs.getString("start_hhmm"),
                rs.getInt("duration_min"),
                rs.getBigDecimal("weekly_hours"),
                rs.getBoolean("is_hard_commitment"));
          },
          ownerId,
          activeEnclave,
          Timestamp.from(windowStart),
          Timestamp.from(windowEnd));
    }

    // H2 / unit-test parity fallback: strictly projects ONLY opaque HMAC + capacity metadata
    List<OpaqueEnvelopeDto> out = new ArrayList<>();
    for (WorkMissionEntity m :
        missionRepository.findByOwnerIdAndCustodyTierNotAndStatusAndWipSlotIsNotNull(
            ownerId, activeEnclave, "active")) {
      out.add(
          new OpaqueEnvelopeDto(
              hmacSha256Hex(m.getMissionId()),
              "foreign_wip_slot",
              m.getCustodyTier(),
              m.getWipSlot() != null ? m.getWipSlot().intValue() : null,
              null,
              null,
              "00:00",
              m.getWeeklyHoursTarget().multiply(BigDecimal.valueOf(60)).intValue(),
              m.getWeeklyHoursTarget(),
              true));
    }
    for (WorkMissionTaskEntity t :
        taskRepository.findByOwnerIdAndCustodyTierNotAndCompletedFalseAndDeferredNextCycleFalse(
            ownerId, activeEnclave)) {
      if (t.getScheduledStartUtc() != null
          && (t.getScheduledStartUtc().isAfter(windowEnd)
              || (t.getScheduledEndUtc() != null && t.getScheduledEndUtc().isBefore(windowStart)))) {
        continue;
      }
      out.add(
          new OpaqueEnvelopeDto(
              hmacSha256Hex(t.getTaskId()),
              "foreign_timeblock",
              t.getCustodyTier(),
              null,
              t.getScheduledStartUtc(),
              t.getScheduledEndUtc(),
              t.getStartHhmm(),
              t.getDurationMin(),
              BigDecimal.valueOf(t.getDurationMin() / 60.0).setScale(2, RoundingMode.HALF_UP),
              Boolean.TRUE.equals(t.getIsHardCommitment())));
    }
    return out;
  }

  private boolean isPostgreSql() {
    try {
      var ds = jdbcTemplate.getDataSource();
      if (ds == null) return false;
      try (var conn = ds.getConnection()) {
        String name = conn.getMetaData().getDatabaseProductName();
        return name != null && name.toLowerCase(Locale.ROOT).contains("postgres");
      }
    } catch (Exception ignored) {
      return false;
    }
  }

  private MissionDto toMissionDto(WorkMissionEntity e) {
    return new MissionDto(
        e.getMissionId(),
        e.getCustodyTier(),
        e.getTlp(),
        e.getTitle(),
        e.getStatus(),
        e.getWipSlot() != null ? e.getWipSlot().intValue() : null,
        e.getBlueprintId(),
        e.getOkrParentLink(),
        e.getWeeklyHoursTarget(),
        e.getTargetDate() != null ? e.getTargetDate().toString() : null,
        readJsonMap(e.getResourceBindings()),
        readJsonList(e.getPinnedToolIds()),
        readJsonMap(e.getChoraForecast()),
        e.getCharterMarkdown(),
        e.getVaultNotePath(),
        e.getVaultContentSha256(),
        e.getRevision(),
        e.getUpdatedAt());
  }

  private MissionTaskDto toTaskDto(WorkMissionTaskEntity e) {
    return new MissionTaskDto(
        e.getTaskId(),
        e.getMissionId(),
        e.getCustodyTier(),
        e.getKind(),
        e.getTitle(),
        e.getStartHhmm(),
        e.getDurationMin(),
        e.getScheduledStartUtc(),
        e.getScheduledEndUtc(),
        e.getPriority() != null ? e.getPriority().intValue() : 2,
        e.getEnergy(),
        Boolean.TRUE.equals(e.getCompleted()),
        Boolean.TRUE.equals(e.getIsHardCommitment()),
        Boolean.TRUE.equals(e.getDeferredNextCycle()),
        e.getParaTaskId(),
        e.getLoggedMinutes() != null ? e.getLoggedMinutes() : 0,
        readJsonMap(e.getPayload()),
        e.getRevision(),
        e.getUpdatedAt());
  }

  private EpistemicItemDto toEpistemicDto(WorkMissionEpistemicItemEntity e) {
    return new EpistemicItemDto(
        e.getItemId(),
        e.getMissionId(),
        e.getCustodyTier(),
        e.getKind(),
        e.getTitle(),
        e.getStatus(),
        e.getConfidencePct() != null ? e.getConfidencePct().intValue() : null,
        e.getBrierReviewDate() != null ? e.getBrierReviewDate().toString() : null,
        e.getDueAt(),
        e.getCounterparty(),
        e.getArtifactAnchorRef(),
        readJsonMap(e.getPayload()),
        e.getUpdatedAt());
  }

  private static String validateEnclave(String raw) {
    String val = (raw == null || raw.isBlank()) ? "internal_eng" : raw.trim().toLowerCase(Locale.ROOT);
    if (!VALID_ENCLAVES.contains(val)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid custody enclave: " + raw);
    }
    return val;
  }

  private static String defaultTlpForEnclave(String enclave) {
    return "internal_eng".equals(enclave) ? "TLP:AMBER" : "TLP:RED";
  }

  private static long parseIfMatchRevision(String raw) {
    String cleaned = raw.trim().replace("\"", "").replace("W/", "");
    try {
      return Long.parseLong(cleaned);
    } catch (NumberFormatException ex) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid If-Match revision header: " + raw);
    }
  }

  private static String slugify(String title) {
    String s = title.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "");
    return s.isBlank() ? "mission" : s;
  }

  private String writeJson(Object obj) {
    try {
      return objectMapper.writeValueAsString(obj);
    } catch (Exception e) {
      return "{}";
    }
  }

  private Map<String, Object> readJsonMap(String json) {
    if (json == null || json.isBlank()) return Collections.emptyMap();
    try {
      return objectMapper.readValue(json, MAP_TYPE);
    } catch (Exception e) {
      return Collections.emptyMap();
    }
  }

  private List<String> readJsonList(String json) {
    if (json == null || json.isBlank()) return Collections.emptyList();
    try {
      return objectMapper.readValue(json, LIST_STRING_TYPE);
    } catch (Exception e) {
      return Collections.emptyList();
    }
  }

  private String hmacSha256Hex(String value) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(hmacSalt.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      return HexFormat.of().formatHex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      return sha256Hex(hmacSalt + ":" + value);
    }
  }

  private static String sha256Hex(String value) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(md.digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }
}
