package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Verifies WBS 1.7 (mount-stages-wheel-gate, NOESIS-3205) contract invariants on the Modulo side.
 * Companion Noesis PR: https://github.com/KrasForge/Noesis/pull/3054
 */
class NoesisMountStagesWheelGateTest {
  private final ObjectMapper json = new ObjectMapper();

  // mount-stages-wheel-gate/REQ-028
  @Test
  void all68AllowlistedToolsAreExposedAndPackagedUnderNoesis() throws Exception {
    JsonNode contract = NoesisToolContractValidator.loadFromClasspath(json);
    JsonNode allowlist = contract.path("allowlist");
    assertEquals(68, allowlist.size());

    Set<String> seen = new HashSet<>();
    for (JsonNode entry : allowlist) {
      String name = entry.path("name").asText();
      String status = entry.path("status").asText();
      String packagedModule = entry.path("packaged_module").asText();
      String packagedSymbol = entry.path("packaged_symbol").asText();

      assertTrue(seen.add(name), "Duplicate allowlist tool: " + name);
      assertEquals("exposed", status, "Tool must be mounted/exposed after WBS 1.7: " + name);
      assertTrue(
          packagedModule.startsWith("src/noesis/"),
          "Packaged module for " + name + " must live under src/noesis/, got " + packagedModule);
      assertFalse(
          packagedModule.startsWith("src/kb/"),
          "Packaged module for " + name + " must not import src/kb/: " + packagedModule);
      assertFalse(packagedSymbol.isBlank(), "Missing packaged_symbol for " + name);
    }
    assertEquals(NoesisIntakeBridge.TOOLS, seen);
    assertFalse(seen.contains(NoesisIntakeBridge.DISTILL_TOOL));
  }

  // mount-stages-wheel-gate/REQ-028
  @Test
  void d4DiscrepancyMarkedReconciledAndSharedContractMatchesClasspath() throws Exception {
    JsonNode contract = NoesisToolContractValidator.loadFromClasspath(json);
    JsonNode d4 = contract.path("reconciliation_discrepancies").path("D4");
    assertEquals("reconciled", d4.path("status").asText());
    assertTrue(d4.path("companion_pr").asText().contains("KrasForge/Noesis/pull/3054"));

    Path shared = resolveSharedContractPath();
    if (shared != null) {
      byte[] sharedBytes = Files.readAllBytes(shared);
      byte[] classpathBytes = NoesisToolContractValidator.class
          .getResourceAsStream(NoesisToolContractValidator.RESOURCE_PATH).readAllBytes();
      assertArrayEquals(sharedBytes, classpathBytes);
    }
  }

  private static Path resolveSharedContractPath() {
    for (Path candidate : new Path[] {
        Path.of("shared/contracts/noesis-intake-tool-contract.json"),
        Path.of("../shared/contracts/noesis-intake-tool-contract.json")}) {
      if (Files.exists(candidate)) {
        return candidate;
      }
    }
    return null;
  }
}
