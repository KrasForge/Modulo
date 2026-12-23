package com.modulo.integrations.techne;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import java.nio.file.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** A real working copy behind a real Techne. Run by {@code scripts/techne-worktree-it.sh}. */
@EnabledIfEnvironmentVariable(named = "WORKTREE_IT_URL", matches = ".+")
class CapsuleUpstreamIntegrationTest {
  @Test void theStateComesBackUntilTheWorkingCopyChanges() throws Exception {
    var user = new User();
    user.setOidcSubject("owner");
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUser()).thenReturn(user);
    var json = new ObjectMapper();
    var capsules = new CapsuleController(json, users, "owner", System.getenv("WORKTREE_IT_URL"), System.getenv("WORKTREE_IT_TOKEN_FILE"), "", "", "");
    var state = capsules.park(new CapsuleController.Park("lamp", "pytest -q"));
    assertEquals("a.txt", state.at("/changes/0/path").asText());
    // As it is after a stay in the store of the browser.
    var kept = json.readTree(json.writeValueAsString(state));
    var same = capsules.compare(kept);
    assertTrue(same.path("same").asBoolean());
    assertEquals(state.path("changes_sha256"), same.at("/now/changes_sha256"));
    assertEquals("pytest -q", same.path("next_verification").asText());

    Files.writeString(Path.of(System.getenv("WORKTREE_IT_COPY"), "b.txt"), "new");
    var changed = capsules.compare(kept);
    assertFalse(changed.path("same").asBoolean());
    assertEquals("b.txt", changed.at("/differences/0/path").asText());
  }
}
