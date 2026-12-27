package com.modulo.workmissions;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public final class WorkMissionsDtos {

  private WorkMissionsDtos() {}

  public record MissionDto(
      @JsonProperty("mission_id") String missionId,
      @JsonProperty("custody_tier") String custodyTier,
      String tlp,
      String title,
      String status,
      @JsonProperty("wip_slot") Integer wipSlot,
      @JsonProperty("blueprint_id") String blueprintId,
      @JsonProperty("okr_parent_link") String okrParentLink,
      @JsonProperty("weekly_hours_target") BigDecimal weeklyHoursTarget,
      @JsonProperty("target_date") String targetDate,
      @JsonProperty("resource_bindings") Map<String, Object> resourceBindings,
      @JsonProperty("pinned_tool_ids") List<String> pinnedToolIds,
      @JsonProperty("chora_forecast") Map<String, Object> choraForecast,
      @JsonProperty("charter_markdown") String charterMarkdown,
      @JsonProperty("vault_note_path") String vaultNotePath,
      @JsonProperty("vault_content_sha256") String vaultContentSha256,
      long revision,
      @JsonProperty("updated_at") Instant updatedAt) {}

  public record EpistemicItemDto(
      @JsonProperty("item_id") String itemId,
      @JsonProperty("mission_id") String missionId,
      @JsonProperty("custody_tier") String custodyTier,
      String kind,
      String title,
      String status,
      @JsonProperty("confidence_pct") Integer confidencePct,
      @JsonProperty("brier_review_date") String brierReviewDate,
      @JsonProperty("due_at") Instant dueAt,
      String counterparty,
      @JsonProperty("artifact_anchor_ref") String artifactAnchorRef,
      Map<String, Object> payload,
      @JsonProperty("updated_at") Instant updatedAt) {}

  public record MissionTaskDto(
      @JsonProperty("task_id") String taskId,
      @JsonProperty("mission_id") String missionId,
      @JsonProperty("custody_tier") String custodyTier,
      String kind,
      String title,
      @JsonProperty("start_hhmm") String startHhmm,
      @JsonProperty("duration_min") int durationMin,
      @JsonProperty("scheduled_start_utc") Instant scheduledStartUtc,
      @JsonProperty("scheduled_end_utc") Instant scheduledEndUtc,
      int priority,
      String energy,
      boolean completed,
      @JsonProperty("is_hard_commitment") boolean isHardCommitment,
      @JsonProperty("deferred_next_cycle") boolean deferredNextCycle,
      @JsonProperty("para_task_id") String paraTaskId,
      @JsonProperty("logged_minutes") int loggedMinutes,
      Map<String, Object> payload,
      long revision,
      @JsonProperty("updated_at") Instant updatedAt) {}

  /**
   * Zero-leak opaque envelope (`UI-INV-04` / `SAB-UI-02-SERVER`): strictly omits foreign titles,
   * notes, artifact refs, repos, and client names.
   */
  public record OpaqueEnvelopeDto(
      @JsonProperty("slot_hmac") String slotHmac,
      String kind,
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("wip_slot") Integer wipSlot,
      @JsonProperty("start_utc") Instant startUtc,
      @JsonProperty("end_utc") Instant endUtc,
      @JsonProperty("start_hhmm") String startHhmm,
      @JsonProperty("duration_min") int durationMin,
      @JsonProperty("weekly_hours") BigDecimal weeklyHours,
      @JsonProperty("is_hard_commitment") boolean isHardCommitment) {}

  public record ProcessNodeStepDto(
      String id,
      String label,
      String status,
      @JsonProperty("output_summary") String outputSummary) {}

  public record WorkflowRunDto(
      @JsonProperty("run_id") String runId,
      @JsonProperty("mission_id") String missionId,
      @JsonProperty("task_id") String taskId,
      @JsonProperty("custody_tier") String custodyTier,
      String workflow,
      String tier,
      String prompt,
      String status,
      @JsonProperty("worktree_branch") String worktreeBranch,
      @JsonProperty("resource_bindings") Map<String, Object> resourceBindings,
      List<ProcessNodeStepDto> steps,
      @JsonProperty("bundle_path") String bundlePath,
      @JsonProperty("updated_at") Instant updatedAt) {}

  public record BootstrapResponse(
      @JsonProperty("active_enclave") String activeEnclave,
      @JsonProperty("max_concurrent_epics") int maxConcurrentEpics,
      List<MissionDto> missions,
      List<MissionTaskDto> tasks,
      @JsonProperty("epistemic_items") List<EpistemicItemDto> epistemicItems,
      @JsonProperty("opaque_envelopes") List<OpaqueEnvelopeDto> opaqueEnvelopes,
      @JsonProperty("workflow_runs") List<WorkflowRunDto> workflowRuns) {}

  public record UpsertMissionRequest(
      @JsonProperty("mission_id") @JsonAlias("missionId") String missionId,
      @JsonProperty("custody_tier") @JsonAlias("custodyTier") String custodyTier,
      String tlp,
      String title,
      String status,
      @JsonProperty("wip_slot") @JsonAlias("wipSlot") Integer wipSlot,
      @JsonProperty("swap_out_slot") @JsonAlias("swapOutSlot") Integer swapOutSlot,
      @JsonProperty("max_concurrent_epics") @JsonAlias("maxConcurrentEpics") Integer maxConcurrentEpics,
      @JsonProperty("blueprint_id") @JsonAlias("blueprintId") String blueprintId,
      @JsonProperty("okr_parent_link") @JsonAlias("okrParentLink") String okrParentLink,
      @JsonProperty("weekly_hours_target") @JsonAlias("weeklyHoursTarget") BigDecimal weeklyHoursTarget,
      @JsonProperty("target_date") @JsonAlias("targetDate") String targetDate,
      @JsonProperty("resource_bindings") @JsonAlias("resourceBindings") Map<String, Object> resourceBindings,
      @JsonProperty("pinned_tool_ids") @JsonAlias("pinnedToolIds") List<String> pinnedToolIds,
      @JsonProperty("chora_forecast") @JsonAlias("choraForecast") Map<String, Object> choraForecast,
      @JsonProperty("charter_markdown") @JsonAlias("charterMarkdown") String charterMarkdown) {}

  public record UpsertTaskRequest(
      @JsonProperty("task_id") @JsonAlias("taskId") String taskId,
      @JsonProperty("mission_id") @JsonAlias("missionId") String missionId,
      @JsonProperty("custody_tier") @JsonAlias("custodyTier") String custodyTier,
      String kind,
      String title,
      @JsonProperty("start_hhmm") @JsonAlias("startHhmm") String startHhmm,
      @JsonProperty("duration_min") @JsonAlias("durationMin") Integer durationMin,
      @JsonProperty("scheduled_start_utc") @JsonAlias("scheduledStartUtc") Instant scheduledStartUtc,
      @JsonProperty("scheduled_end_utc") @JsonAlias("scheduledEndUtc") Instant scheduledEndUtc,
      Integer priority,
      String energy,
      Boolean completed,
      @JsonProperty("is_hard_commitment") @JsonAlias("isHardCommitment") Boolean isHardCommitment,
      @JsonProperty("deferred_next_cycle") @JsonAlias("deferredNextCycle") Boolean deferredNextCycle,
      @JsonProperty("para_task_id") @JsonAlias("paraTaskId") String paraTaskId,
      @JsonProperty("logged_minutes") @JsonAlias("loggedMinutes") Integer loggedMinutes,
      Map<String, Object> payload) {}

  public record UpsertEpistemicRequest(
      @JsonProperty("item_id") @JsonAlias("itemId") String itemId,
      @JsonProperty("mission_id") @JsonAlias("missionId") String missionId,
      @JsonProperty("custody_tier") @JsonAlias("custodyTier") String custodyTier,
      String kind,
      String title,
      String status,
      @JsonProperty("confidence_pct") @JsonAlias("confidencePct") Integer confidencePct,
      @JsonProperty("brier_review_date") @JsonAlias("brierReviewDate") String brierReviewDate,
      @JsonProperty("due_at") @JsonAlias("dueAt") Instant dueAt,
      String counterparty,
      @JsonProperty("artifact_anchor_ref") @JsonAlias("artifactAnchorRef") String artifactAnchorRef,
      Map<String, Object> payload) {}

  public record ScheduleBlockerInput(
      @JsonProperty("item_id") @JsonAlias("itemId") String itemId,
      String title,
      String domain,
      int priority,
      @JsonProperty("deadline_hours") @JsonAlias("deadlineHours") Double deadlineHours,
      @JsonProperty("estimated_hours") @JsonAlias("estimatedHours") Double estimatedHours,
      @JsonProperty("downstream_praxis_blocked_count") @JsonAlias("downstreamPraxisBlockedCount")
          int downstreamPraxisBlockedCount,
      @JsonProperty("blocked_by") @JsonAlias("blockedBy") List<String> blockedBy,
      @JsonProperty("hard_deadline") @JsonAlias("hardDeadline") boolean hardDeadline) {}

  public record CalendarBlockInput(
      String title,
      @JsonProperty("start_hhmm") @JsonAlias("startHhmm") String startHhmm,
      @JsonProperty("duration_min") @JsonAlias("durationMin") int durationMin,
      @JsonProperty("is_hard") @JsonAlias("isHard") boolean isHard) {}

  public record ScheduleSolveRequest(
      @JsonProperty("active_enclave") @JsonAlias("activeEnclave") String activeEnclave,
      @JsonProperty("sleep_floor_hours") @JsonAlias("sleepFloorHours") Double sleepFloorHours,
      @JsonProperty("deep_work_daily_ceiling_hours") @JsonAlias("deepWorkDailyCeilingHours")
          Double deepWorkDailyCeilingHours,
      @JsonProperty("planned_deep_hours") @JsonAlias("plannedDeepHours") Double plannedDeepHours,
      @JsonProperty("calendar_blocks") @JsonAlias("calendarBlocks") List<CalendarBlockInput> calendarBlocks,
      List<ScheduleBlockerInput> blockers) {}

  public record ChoraForecastDto(
      @JsonProperty("receipt_ref") String receiptRef,
      @JsonProperty("p50_date") String p50Date,
      @JsonProperty("p80_date") String p80Date,
      @JsonProperty("p95_date") String p95Date) {}

  public record ScheduleSolveResponse(
      String status,
      @JsonProperty("slack_hours") double slackHours,
      @JsonProperty("conflict_count") int conflictCount,
      @JsonProperty("unsat_core_atoms") List<String> unsatCoreAtoms,
      @JsonProperty("ranked_blocker_ids") List<String> rankedBlockerIds,
      @JsonProperty("chora_forecast") ChoraForecastDto choraForecast,
      @JsonProperty("solver_engine") String solverEngine) {}

  public record WorkflowDispatchRequest(
      @JsonProperty("mission_id") @JsonAlias("missionId") String missionId,
      @JsonProperty("task_id") @JsonAlias("taskId") String taskId,
      @JsonProperty("custody_tier") @JsonAlias("custodyTier") String custodyTier,
      String workflow,
      String tier,
      String prompt,
      @JsonProperty("resource_bindings") @JsonAlias("resourceBindings") Map<String, Object> resourceBindings) {}

  public record WorkflowControlRequest(
      String action,
      @JsonProperty("node_id") @JsonAlias("nodeId") String nodeId,
      String reason) {}

  public record LineCommentDto(
      String file,
      int line,
      String comment) {}

  public record GateSteerRequest(
      String action,
      String pack,
      @JsonProperty("gate_plugin_id") @JsonAlias("gatePluginId") String gatePluginId,
      @JsonProperty("artifact_ref") @JsonAlias("artifactRef") String artifactRef,
      @JsonProperty("artifact_sha256") @JsonAlias("artifactSha256") String artifactSha256,
      @JsonProperty("current_artifact_sha256") @JsonAlias("currentArtifactSha256")
          String currentArtifactSha256,
      String rationale,
      String tlp,
      String enclave,
      @JsonProperty("run_id") @JsonAlias("runId") String runId,
      @JsonProperty("line_comments") @JsonAlias("lineComments") List<LineCommentDto> lineComments) {}

  public record GateSteerResponse(
      @JsonProperty("gate_id") String gateId,
      String action,
      String status,
      @JsonProperty("receipt_hash") String receiptHash,
      @JsonProperty("merkle_root") String merkleRoot,
      @JsonProperty("resumed_run_id") String resumedRunId,
      @JsonProperty("comment_count") int commentCount,
      String summary) {}
}
