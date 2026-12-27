package com.modulo.workmissions;

import com.modulo.security.AuthenticatedUserService;
import com.modulo.workmissions.WorkMissionsDtos.*;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Work & Missions Workspace Perspective v2.0 REST API ({@code /api/work-missions/*}).
 *
 * <p>Enforces PostgreSQL RLS + cross-enclave opaque capacity envelopes ({@code UI-INV-04},
 * {@code SAB-UI-02-SERVER}), atomic WIP cap swaps ({@code UI-INV-01}), attested gate immutability
 * ({@code UI-INV-03}), live Logos Clingo + Chora scheduling, Praxis workflow dispatch/control, and
 * Ed25519 / line-anchored gate steering.
 */
@RestController
@RequestMapping("/api/work-missions")
public class WorkMissionsController {

  private final WorkMissionsService service;
  private final AuthenticatedUserService users;

  public WorkMissionsController(WorkMissionsService service, AuthenticatedUserService users) {
    this.service = service;
    this.users = users;
  }

  @GetMapping("/bootstrap")
  public BootstrapResponse bootstrap(
      @RequestParam(name = "enclave", defaultValue = "internal_eng") String enclave,
      @RequestParam(name = "windowStart", required = false) Instant windowStart,
      @RequestParam(name = "windowEnd", required = false) Instant windowEnd) {
    long ownerId = users.requireUserId();
    return service.bootstrap(ownerId, enclave, windowStart, windowEnd);
  }

  @PostMapping("/missions")
  public MissionDto createMission(
      @RequestBody UpsertMissionRequest request,
      @RequestHeader(name = "If-Match", required = false) String ifMatch) {
    long ownerId = users.requireUserId();
    return service.upsertMission(ownerId, request, ifMatch);
  }

  @PatchMapping("/missions/{missionId}")
  public MissionDto patchMission(
      @PathVariable String missionId,
      @RequestBody UpsertMissionRequest request,
      @RequestHeader(name = "If-Match", required = false) String ifMatch) {
    long ownerId = users.requireUserId();
    UpsertMissionRequest merged =
        new UpsertMissionRequest(
            missionId,
            request.custodyTier(),
            request.tlp(),
            request.title(),
            request.status(),
            request.wipSlot(),
            request.swapOutSlot(),
            request.maxConcurrentEpics(),
            request.blueprintId(),
            request.okrParentLink(),
            request.weeklyHoursTarget(),
            request.targetDate(),
            request.resourceBindings(),
            request.pinnedToolIds(),
            request.choraForecast(),
            request.charterMarkdown());
    return service.upsertMission(ownerId, merged, ifMatch);
  }

  @PostMapping("/tasks")
  public MissionTaskDto createTask(@RequestBody UpsertTaskRequest request) {
    long ownerId = users.requireUserId();
    return service.upsertTask(ownerId, request);
  }

  @PatchMapping("/tasks/{taskId}")
  public MissionTaskDto patchTask(
      @PathVariable String taskId, @RequestBody UpsertTaskRequest request) {
    long ownerId = users.requireUserId();
    UpsertTaskRequest merged =
        new UpsertTaskRequest(
            taskId,
            request.missionId(),
            request.custodyTier(),
            request.kind(),
            request.title(),
            request.startHhmm(),
            request.durationMin(),
            request.scheduledStartUtc(),
            request.scheduledEndUtc(),
            request.priority(),
            request.energy(),
            request.completed(),
            request.isHardCommitment(),
            request.deferredNextCycle(),
            request.paraTaskId(),
            request.loggedMinutes(),
            request.payload());
    return service.upsertTask(ownerId, merged);
  }

  @PostMapping("/epistemic")
  public EpistemicItemDto upsertEpistemic(@RequestBody UpsertEpistemicRequest request) {
    long ownerId = users.requireUserId();
    return service.upsertEpistemicItem(ownerId, request);
  }

  @PostMapping("/schedule/solve")
  public ScheduleSolveResponse solveSchedule(
      @RequestBody(required = false) ScheduleSolveRequest request) {
    long ownerId = users.requireUserId();
    return service.solveSchedule(ownerId, request);
  }

  @PostMapping("/workflows/dispatch")
  public WorkflowRunDto dispatchWorkflow(@RequestBody WorkflowDispatchRequest request) {
    long ownerId = users.requireUserId();
    return service.dispatchWorkflow(ownerId, request);
  }

  @PostMapping("/workflows/{runId}/control")
  public WorkflowRunDto controlWorkflow(
      @PathVariable String runId, @RequestBody WorkflowControlRequest request) {
    long ownerId = users.requireUserId();
    return service.controlWorkflow(ownerId, runId, request);
  }

  @PostMapping("/gates/{gateId}/steer")
  public GateSteerResponse steerGate(
      @PathVariable String gateId, @RequestBody GateSteerRequest request) {
    long ownerId = users.requireUserId();
    return service.steerGate(ownerId, gateId, request);
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
