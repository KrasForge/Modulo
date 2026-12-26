package com.modulo.plugin;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ClosedWorldPluginCatalogServiceTest {

  private final ClosedWorldPluginCatalogService service =
      new ClosedWorldPluginCatalogService(new ObjectMapper());

  @Test
  void loadsAll200PluginsWithExactPackQuotasAndMatchesSharedRegistry() throws Exception {
    assertEquals(200, service.totalCount());
    Map<String, Integer> counts = service.packCounts();
    assertEquals(16, counts.size());
    assertEquals(8, counts.get("physical"));
    assertEquals(6, counts.get("lab_bench"));
    assertEquals(14, counts.get("core_ops"));

    Path shared = Path.of("..", "shared", "plugins", "closed-world-registry-200.json");
    if (Files.isRegularFile(shared)) {
      Path resource = Path.of("src", "main", "resources", "plugin", "closed-world-registry-200.json");
      assertEquals(Files.readString(shared), Files.readString(resource));
    }
  }

  @Test
  void supportsFilteringByPackRuntimeAndEnclave() {
    List<ClosedWorldPluginCatalogService.ClosedWorldPluginRecord> labBench =
        service.listPlugins("lab_bench", null, null);
    assertEquals(6, labBench.size());

    var signer = service.findById("inbox.ed25519_signer_gate").orElseThrow();
    assertEquals(44, signer.pluginNumber());
    assertTrue(signer.requiresEd25519Signature());
    assertFalse(signer.allowCloudLlm());

    var exitHatch = service.findById("core_ops.universal_export_archiver").orElseThrow();
    assertEquals(197, exitHatch.pluginNumber());
    assertEquals("core_ops", exitHatch.pack());
  }
}
