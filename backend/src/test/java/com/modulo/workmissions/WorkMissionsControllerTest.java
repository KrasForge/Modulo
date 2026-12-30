package com.modulo.workmissions;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc(addFilters = false)
@ActiveProfiles("test")
class WorkMissionsControllerTest {

  private static final String CANARY_SECRET = "CANARY_AIRGAP_991";
  private static final String VALID_SHA_A = "a".repeat(64);
  private static final String VALID_SHA_B = "b".repeat(64);

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;
  @Autowired private UserRepository userRepository;
  @Autowired private WorkMissionRepository missionRepository;
  @Autowired private WorkMissionTaskRepository taskRepository;
  @Autowired private WorkMissionEpistemicItemRepository epistemicRepository;

  @MockBean private AuthenticatedUserService authenticatedUserService;

  private Long ownerId;

  @BeforeEach
  void setUp() {
    taskRepository.deleteAll();
    epistemicRepository.deleteAll();
    missionRepository.deleteAll();

    User user =
        userRepository
            .findByUsername("workmissions_tester")
            .orElseGet(
                () -> {
                  User u = new User();
                  u.setUsername("workmissions_tester");
                  u.setEmail("workmissions_tester@modulo.local");
                  return userRepository.save(u);
                });
    ownerId = user.getId();
    when(authenticatedUserService.requireUserId()).thenReturn(ownerId);
  }

  @Test
  void sabUi02Server_bootstrapUnderInternalEngContainsZeroBytesOfForeignAirgapCanary()
      throws Exception {
    // Seed an active mission and scheduled task inside engagement_airgap containing CANARY_AIRGAP_991
    var airgapMission =
        Map.of(
            "mission_id", "M-AIRGAP-1",
            "custody_tier", "engagement_airgap",
            "tlp", "TLP:RED",
            "title", "Client Audit " + CANARY_SECRET,
            "status", "active",
            "wip_slot", 2,
            "weekly_hours_target", new BigDecimal("10.00"),
            "charter_markdown", "Top secret details about " + CANARY_SECRET);
    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(airgapMission)))
        .andExpect(status().isOk());

    var airgapTask =
        Map.of(
            "task_id", "T-AIRGAP-1",
            "mission_id", "M-AIRGAP-1",
            "custody_tier", "engagement_airgap",
            "kind", "human_task",
            "title", "Inspect vault reentrancy " + CANARY_SECRET,
            "start_hhmm", "10:00",
            "duration_min", 90);
    mockMvc
        .perform(
            post("/api/work-missions/tasks")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(airgapTask)))
        .andExpect(status().isOk());

    // Seed an internal_eng mission
    var engMission =
        Map.of(
            "mission_id", "M-14",
            "custody_tier", "internal_eng",
            "tlp", "TLP:AMBER",
            "title", "Basanos Wave A",
            "status", "active",
            "wip_slot", 1,
            "resource_bindings", Map.of("repo_path", "KrasForge/Basanos", "git_branch", "feat/cpg-v2"));
    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(engMission)))
        .andExpect(status().isOk());

    // Raw HTTP bootstrap under internal_eng must contain ZERO bytes of CANARY_AIRGAP_991
    MvcResult result =
        mockMvc
            .perform(get("/api/work-missions/bootstrap").param("enclave", "internal_eng"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.active_enclave").value("internal_eng"))
            .andExpect(jsonPath("$.missions.length()").value(1))
            .andExpect(jsonPath("$.missions[0].mission_id").value("M-14"))
            .andExpect(jsonPath("$.opaque_envelopes.length()").value(2))
            .andReturn();

    String rawJson = result.getResponse().getContentAsString();
    assertThat(rawJson).doesNotContain(CANARY_SECRET);
    assertThat(rawJson).doesNotContain("M-AIRGAP-1");
    assertThat(rawJson).doesNotContain("T-AIRGAP-1");
    assertThat(rawJson).contains("foreign_wip_slot");
    assertThat(rawJson).contains("foreign_timeblock");
  }

  @Test
  void enforcesWipCapSwapIfMatchRevisionAndSystemGateImmutability() throws Exception {
    // Fill slots 1 and 2
    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "mission_id", "M-1",
                            "custody_tier", "internal_eng",
                            "title", "Mission One",
                            "status", "active"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.wip_slot").value(1))
        .andExpect(jsonPath("$.revision").value(1));

    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "mission_id", "M-2",
                            "custody_tier", "internal_eng",
                            "title", "Mission Two",
                            "status", "active"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.wip_slot").value(2));

    // Activating 3rd mission without swap_out_slot -> 409 WipCapRequiresSwap
    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "mission_id", "M-3",
                            "custody_tier", "internal_eng",
                            "title", "Mission Three",
                            "status", "active"))))
        .andExpect(status().isConflict());

    // Atomic WIP swap into slot 2 succeeds
    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "mission_id", "M-3",
                            "custody_tier", "internal_eng",
                            "title", "Mission Three",
                            "status", "active",
                            "swap_out_slot", 2))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.wip_slot").value(2));

    // Stale If-Match revision -> 412 Precondition Failed
    mockMvc
        .perform(
            patch("/api/work-missions/missions/M-1")
                .header("If-Match", "99")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("title", "Stale update"))))
        .andExpect(status().isPreconditionFailed());

    // A change to what the caller does not have is no way to create it
    for (String path : List.of("missions/M-not-mine", "tasks/T-not-mine")) {
      mockMvc
          .perform(
              patch("/api/work-missions/" + path)
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(objectMapper.writeValueAsString(Map.of("title", "planted"))))
          .andExpect(status().isNotFound());
    }
    assertThat(missionRepository.findByOwnerIdAndMissionId(ownerId, "M-not-mine")).isEmpty();

    // Manual tick of system_gate -> 409 AttestedGateImmutable (UI-INV-03)
    mockMvc
        .perform(
            post("/api/work-missions/tasks")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "task_id", "G-1",
                            "mission_id", "M-1",
                            "custody_tier", "internal_eng",
                            "kind", "system_gate",
                            "title", "Anti-Slop Gate",
                            "completed", true))))
        .andExpect(status().isConflict());
  }

  @Test
  void dispatchesWorkflowSteersGateAndDetects409ArtifactDrift() throws Exception {
    // Seed mission with resource bindings
    mockMvc
        .perform(
            post("/api/work-missions/missions")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "mission_id", "M-14",
                            "custody_tier", "internal_eng",
                            "title", "Basanos Wave A",
                            "status", "active",
                            "resource_bindings",
                                Map.of("repo_path", "KrasForge/Basanos", "git_branch", "feat/cpg-v2")))))
        .andExpect(status().isOk());

    // Dispatch workflow inherits repo_path & git_branch (UI-INV-07)
    MvcResult runRes =
        mockMvc
            .perform(
                post("/api/work-missions/workflows/dispatch")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        objectMapper.writeValueAsString(
                            Map.of(
                                "mission_id", "M-14",
                                "custody_tier", "internal_eng",
                                "workflow", "/implement",
                                "tier", "2",
                                "prompt", "Add Souffle missing_sibling_guard rule"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("RUNNING"))
            .andExpect(jsonPath("$.worktree_branch").value("feat/cpg-v2"))
            .andExpect(jsonPath("$.resource_bindings.repo_path").value("KrasForge/Basanos"))
            .andReturn();

    String runId = objectMapper.readTree(runRes.getResponse().getContentAsString()).get("run_id").asText();

    // Pause then Request Changes with line-anchored comment resumes run
    mockMvc
        .perform(
            post("/api/work-missions/workflows/" + runId + "/control")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("action", "pause"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("PAUSED"));

    mockMvc
        .perform(
            post("/api/work-missions/gates/GATE-1/steer")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "action", "request_changes",
                            "run_id", runId,
                            "line_comments",
                                List.of(
                                    Map.of(
                                        "file", "spec.md",
                                        "line", 24,
                                        "comment", "Tighten timeout bound to <= 50ms"))))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("REVISION_REQUESTED"))
        .andExpect(jsonPath("$.comment_count").value(1));

    // Sign with drifted digest -> 409 ArtifactDrift (SAB-UI-04)
    mockMvc
        .perform(
            post("/api/work-missions/gates/GATE-1/steer")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "action", "sign",
                            "artifact_ref", "spec.md",
                            "artifact_sha256", VALID_SHA_A,
                            "current_artifact_sha256", VALID_SHA_B))))
        .andExpect(status().isConflict());

    // Sign with matching digest -> Ed25519 receipt
    mockMvc
        .perform(
            post("/api/work-missions/gates/GATE-1/steer")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "action", "sign",
                            "artifact_ref", "spec.md",
                            "artifact_sha256", VALID_SHA_A,
                            "current_artifact_sha256", VALID_SHA_A))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("SIGNED"))
        .andExpect(jsonPath("$.receipt_hash").isNotEmpty());

    // Schedule solve via Logos + Chora
    mockMvc
        .perform(
            post("/api/work-missions/schedule/solve")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    objectMapper.writeValueAsString(
                        Map.of(
                            "active_enclave", "internal_eng",
                            "planned_deep_hours", 4.5,
                            "blockers",
                                List.of(
                                    Map.of(
                                        "item_id", "GATE-1",
                                        "title", "Spec Gate",
                                        "domain", "inbox",
                                        "priority", 4,
                                        "downstream_praxis_blocked_count", 3,
                                        "blocked_by", List.of(),
                                        "hard_deadline", true))))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("SAT"))
        .andExpect(jsonPath("$.ranked_blocker_ids[0]").value("GATE-1"))
        .andExpect(jsonPath("$.chora_forecast.p50_date").isNotEmpty());
  }
}
