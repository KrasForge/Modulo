package com.modulo.plugin.manifest;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Everything a plugin may do ({@code plugin_api = "v2"}, ADR 0014). The rules are those of
 * {@code frontend/src/features/workspace/plugins/frame/manifest.ts}; the hubs and their parts come from the
 * same source, through {@code frontend/scripts/pluginManifests.ts}.
 */
public record PluginManifestV2(@JsonProperty(value = "plugin_api", required = true) String pluginApi, @JsonProperty(required = true) String id,
    List<Mount> mount, @JsonProperty("omnibar_commands") List<Command> omnibarCommands,
    @JsonProperty("inbox_capture_types") List<String> inboxCaptureTypes, @JsonProperty(required = true) Capabilities capabilities) {

  public record Mount(String view, String hub, @JsonProperty("sub_tab") String subTab, @JsonProperty("workspace_kind") String workspaceKind,
      @JsonProperty("supported_views") List<String> supportedViews) {
    public Mount { supportedViews = copy(supportedViews); }
  }
  public record Command(String verb, String shortcut) {}
  /** {@code netEgress} is the word "none" or a list of host names. */
  public record Capabilities(@JsonProperty("db_scope") List<String> dbScope, @JsonProperty("metron_read_views") List<String> metronReadViews,
      @JsonProperty("net_egress") JsonNode netEgress, List<String> device) {
    public Capabilities { dbScope = copy(dbScope); metronReadViews = copy(metronReadViews); device = copy(device); }
    public boolean withoutNetwork() { return netEgress != null && netEgress.isTextual() && "none".equals(netEgress.textValue()); }
  }

  public static final int MOST_CHARS = 64 * 1024;
  private static final ObjectMapper JSON = new ObjectMapper().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
  private static final Map<String, List<String>> HUBS = hubs();
  /** Account-menu administration slots reserved strictly for first-party built-in UI views (not a 7th hub). */
  private static final List<String> BUILTIN_SETTINGS_TABS = List.of("plugins", "integrations", "workspace-admin", "security");
  private static final Set<String> VIEWS = Set.of("table", "split", "chora_canvas"), KINDS = Set.of("engineering", "creative");
  private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}"),
      SCOPE = Pattern.compile("notes\\.(?:read|write)|entities\\.read|agents\\.start|(?:state|workspace|session):(?:\\*|[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127})|api:/api/[A-Za-z0-9_/-]+"),
      HOST = Pattern.compile("(?:[a-z0-9-]+\\.)+[a-z]{2,}"), METRON_VIEW = Pattern.compile("[a-z][a-z0-9_]*(?:\\.[a-z][a-z0-9_]*)?"),
      NOT_FROM_MEDIA = Pattern.compile("(?:api:/api/(?:integrations/noesis|knowledge|drills)|state:information-intake|state:flashcards).*");
  /** Permissions of v1 and the scope that covers each. The others are not for plugins with a manifest. */
  private static final Map<String, Set<String>> COVERED = Map.of("notes.read", Set.of("notes.read", "notes.write"), "notes.search", Set.of("notes.read", "notes.write"),
      "notes.write", Set.of("notes.write"), "notes.delete", Set.of("notes.write"));
  private static final Set<String> ALWAYS = Set.of("system.events.publish", "system.events.subscribe");

  public PluginManifestV2 {
    Objects.requireNonNull(id, "id");
    Objects.requireNonNull(capabilities, "capabilities");
    mount = copy(mount);
    omnibarCommands = copy(omnibarCommands);
    inboxCaptureTypes = copy(inboxCaptureTypes);
  }

  private static <T> List<T> copy(List<T> list) { return list == null ? List.of() : List.copyOf(list); }

  private static Map<String, List<String>> hubs() {
    try (InputStream file = PluginManifestV2.class.getResourceAsStream("/plugin/hubs.json")) {
      return JSON.readValue(file, new TypeReference<>() {});
    } catch (IOException damaged) {
      throw new UncheckedIOException(damaged);
    }
  }

  /** Unknown fields are refused: a plugin could otherwise believe that Modulo keeps to them. */
  public static PluginManifestV2 parse(String text) {
    if (text.length() > MOST_CHARS) throw new IllegalArgumentException("The manifest is longer than " + MOST_CHARS + " characters.");
    try {
      return JSON.readValue(text, PluginManifestV2.class);
    } catch (JsonProcessingException | NullPointerException wrong) {
      throw new IllegalArgumentException("The manifest cannot be read: " + (wrong instanceof JsonProcessingException json ? json.getOriginalMessage() : "it has an empty entry"));
    }
  }

  /**
   * What is wrong with it, in sentences. An empty list means that it can be installed.
   * External and JAR plugins may mount strictly into the 6 canonical hubs defined in {@code hubs.json}.
   *
   * @param name the name the plugin gives itself
   * @param permissions what it asks for through v1
   * @param sandboxed whether Modulo runs it itself, in a process that has no network
   */
  public List<String> problems(String name, Collection<String> permissions, boolean sandboxed) {
    return problems(name, permissions, sandboxed, false);
  }

  List<String> problems(String name, Collection<String> permissions, boolean sandboxed, boolean allowBuiltinSettings) {
    List<String> wrong = new ArrayList<>();
    if (!"v2".equals(pluginApi)) wrong.add("plugin_api is not \"v2\".");
    if (!ID.matcher(id).matches()) wrong.add("The id has other characters than letters, digits, dots, dashes and underscores.");
    if (!id.equals(name)) wrong.add("The manifest is for \"" + id + "\", but the plugin calls itself \"" + name + "\".");
    for (Mount one : mount) {
      // The rail holds the 6 hubs only: without one, a view would need an entry of its own there.
      if (one.view() == null || !ID.matcher(one.view()).matches()) wrong.add("A mount has no valid view.");
      List<String> allowedTabs = one.hub() == null ? null
          : allowBuiltinSettings && "settings".equals(one.hub()) ? BUILTIN_SETTINGS_TABS : HUBS.get(one.hub());
      if (allowedTabs == null) wrong.add(one.view() + ": there is no hub \"" + one.hub() + "\".");
      else if (one.subTab() == null || !allowedTabs.contains(one.subTab())) wrong.add(one.view() + ": the hub \"" + one.hub() + "\" has no part \"" + one.subTab() + "\".");
      if (one.workspaceKind() != null && !KINDS.contains(one.workspaceKind())) wrong.add(one.view() + ": unknown kind of workspace \"" + one.workspaceKind() + "\".");
      if (one.supportedViews().isEmpty() || !VIEWS.containsAll(one.supportedViews())) wrong.add(one.view() + ": supported_views is empty or has an unknown entry.");
    }
    List<String> scopes = capabilities.dbScope();
    for (String scope : scopes) if (!SCOPE.matcher(scope).matches()) wrong.add("Unknown db_scope \"" + scope + "\".");
    for (String view : capabilities.metronReadViews()) if (!METRON_VIEW.matcher(view).matches()) wrong.add("\"" + view + "\" is not the name of a Metron view.");
    JsonNode egress = capabilities.netEgress();
    if (egress == null || !(capabilities.withoutNetwork() || egress.isArray())) wrong.add("net_egress is neither \"none\" nor a list of hosts.");
    else if (egress.isArray()) for (JsonNode host : egress) if (!"images".equals(host.textValue()) && (!host.isTextual() || !HOST.matcher(host.textValue()).matches())) wrong.add("net_egress: \"" + host.asText() + "\" is not a host name.");
    if (sandboxed && !capabilities.withoutNetwork()) wrong.add("A JAR runs without a network, so net_egress must be \"none\". A plugin that needs one runs as a workload of its own.");
    // Leisure never enters the knowledge base: neither its requests nor its citations and drills (MODULO-INV-04).
    if (!mount.isEmpty() && mount.stream().allMatch(one -> "media".equals(one.hub())))
      for (String scope : scopes) if (NOT_FROM_MEDIA.matcher(scope).matches()) wrong.add("A plugin in Media may not have \"" + scope + "\".");
    for (String permission : permissions) {
      if (ALWAYS.contains(permission)) continue;
      if (Collections.disjoint(COVERED.getOrDefault(permission, Set.of()), scopes)) wrong.add("It asks for the permission " + permission + ", which its db_scope does not cover.");
    }
    return wrong;
  }
}
