package com.modulo.plugin.manifest;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

class PluginManifestV2Test {
  static final String GOOD = """
      {"plugin_api": "v2", "id": "sync", "mount": [{"view": "sync", "hub": "media", "sub_tab": "library", "supported_views": ["table"]}],
       "capabilities": {"db_scope": ["notes.read"], "metron_read_views": ["life.sleep"], "net_egress": ["api.example.org"]}}""";

  static List<String> problems(String text, String... permissions) { return PluginManifestV2.parse(text).problems("sync", List.of(permissions), false); }
  static void refused(String because, List<String> problems) { assertTrue(problems.toString().contains(because), problems.toString()); }

  /** Both sides have the same rules, so what the frontend writes must be valid here. */
  @Test void theManifestsOfAllInterfacePluginsAreValidHereToo() throws Exception {
    JsonNode hubs = new ObjectMapper().readTree(PluginManifestV2.class.getResourceAsStream("/plugin/hubs.json"));
    assertEquals(6, hubs.size(), "hubs.json must expose strictly the 6 canonical hubs");
    assertFalse(hubs.has("settings"), "settings is an account-menu drawer, not a 7th hub");
    JsonNode all = new ObjectMapper().readTree(Path.of("../frontend/src/features/workspace/plugins/generated/manifests.json").toFile());
    assertTrue(all.size() > 200);
    for (JsonNode one : all) assertEquals(List.of(), PluginManifestV2.parse(one.toString()).problems(one.get("id").asText(), List.of(), false, true), one.get("id").asText());
  }

  @Test void externalPluginsCannotMountIntoSettingsOrSeventhHub() {
    refused("there is no hub \"settings\"", problems(GOOD.replace("\"media\"", "\"settings\"").replace("\"library\"", "\"plugins\"")));
    refused("there is no hub \"custom-root\"", problems(GOOD.replace("\"media\"", "\"custom-root\"").replace("\"library\"", "\"main\"")));
  }

  @Test void permissionsNeedAScope() {
    assertEquals(List.of(), problems(GOOD, "notes.read", "notes.search", "system.events.subscribe"));
    refused("notes.write", problems(GOOD, "notes.write"));
    refused("notes.delete", problems(GOOD, "notes.delete"));
    refused("admin.system", problems(GOOD, "admin.system"));
    assertEquals(List.of(), problems(GOOD.replace("notes.read", "notes.write"), "notes.read", "notes.delete"));
  }

  @Test void whatIsWrongIsSaid() {
    refused("net_egress", problems(GOOD.replace("[\"api.example.org\"]", "\"all\"")));
    refused("net_egress", problems(GOOD.replace(", \"net_egress\": [\"api.example.org\"]", "")));
    refused("not a host name", problems(GOOD.replace("api.example.org", "*.example.org")));
    refused("Unknown db_scope", problems(GOOD.replace("notes.read", "table:users")));
    refused("Metron view", problems(GOOD.replace("life.sleep", "life.sleep; drop")));
    refused("in Media", problems(GOOD.replace("notes.read", "api:/api/drills")));
    refused("supported_views", problems(GOOD.replace("table", "root")));
    for (String unreadable : List.of("", "[]", "{}", GOOD.replace("\"id\"", "\"root_route\": \"/x\", \"id\""), GOOD + "x", GOOD.replace("\"notes.read\"", "null")))
      assertThrows(IllegalArgumentException.class, () -> PluginManifestV2.parse(unreadable), unreadable);
  }
}
