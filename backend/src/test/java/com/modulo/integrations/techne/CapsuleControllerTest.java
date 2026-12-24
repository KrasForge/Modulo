package com.modulo.integrations.techne;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import java.util.Map;
import org.junit.jupiter.api.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class CapsuleControllerTest {
  private final ObjectMapper json = new ObjectMapper();
  private final McpClient techne = mock(McpClient.class);

  private MockMvc as(String subject) {
    var user = new User();
    user.setOidcSubject(subject);
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUser()).thenReturn(user);
    return MockMvcBuilders.standaloneSetup(new CapsuleController(techne, "owner", users)).build();
  }

  @Test void theOwnerParksAndNobodyElse() throws Exception {
    when(techne.call(eq("park_state"), any())).thenReturn(json.readTree("{\"schema\":\"techne.worktree-v1\",\"changes_sha256\":\"abc\"}"));
    String body = "{\"repository\":\"lamp\",\"nextVerification\":\"pytest -q\"}";
    as("owner").perform(post("/api/capsules/state").contentType("application/json").content(body))
        .andExpect(status().isOk()).andExpect(jsonPath("$.changes_sha256").value("abc"));
    verify(techne).call("park_state", Map.of("repository", "lamp", "next_verification", "pytest -q"));
    as("other").perform(post("/api/capsules/state").contentType("application/json").content(body)).andExpect(status().isNotFound());
    as("other").perform(get("/api/capsules")).andExpect(jsonPath("$.worktrees").value(false));
    verifyNoMoreInteractions(techne);
  }

  @Test void aRefusalIsNamedAndAnOutageIsNoComparison() throws Exception {
    when(techne.call(eq("compare_state"), any())).thenReturn(json.readTree("{\"error\":{\"code\":\"invalid_record\"}}"))
        .thenReturn(json.readTree("{\"same\":true}")).thenThrow(new IllegalStateException("down"));
    as("owner").perform(post("/api/capsules/comparison").contentType("application/json").content("{}"))
        .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.error").value("invalid_record"));
    for (int i = 0; i < 2; i++) as("owner").perform(post("/api/capsules/comparison").contentType("application/json").content("{}"))
        .andExpect(status().isServiceUnavailable());
    as("owner").perform(post("/api/capsules/state").contentType("application/json").content("{\"repository\":\"../x\"}")).andExpect(status().isBadRequest());
  }
}
