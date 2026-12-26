package com.modulo.plugin.manifest;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.plugin.api.PluginException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * ADR-0013 ({@code modulo.plugin-v1}) schema and fail-closed Archetype-to-Capability validator.
 *
 * <p>Validates plugin manifests at startup and admission time, and maintains the authoritative
 * in-memory registry of verified plugin taxonomy manifests loaded from {@code shared/plugins/}.
 */
@Component
public class PluginTaxonomyValidator {

  private static final Logger logger = LoggerFactory.getLogger(PluginTaxonomyValidator.class);

  public static final int MAX_MANIFEST_CHARS = 64 * 1024;

  public static final Set<String> ARCHETYPES =
      Set.of("surface", "block", "card", "bridge", "ingest", "publish", "hook");

  public static final Set<String> UI_HUBS =
      Set.of("time_tasks", "inbox", "work_missions", "knowledge", "media", "life");

  public static final Set<String> HUBS =
      Set.of("time_tasks", "inbox", "work_missions", "knowledge", "media", "life", "platform");

  public static final Set<String> STORAGES =
      Set.of("stateless_projector", "core_typed", "plugin_state_v1", "isolated_schema");

  public static final Set<String> MAX_EXPOSURES =
      Set.of("public_eligible", "personal_private", "tlp_restricted");

  /** Core is never a plugin runtime (ADR-0013 Axis 4). */
  public static final Set<String> RUNTIMES = Set.of("first_party", "sandboxed_kata");

  public static final Set<String> CAPABILITIES =
      Set.of(
          "ui.hub_panel",
          "ui.viewkit_canvas",
          "ui.markdown_fence",
          "inbox.emit_signed_decision",
          "inbox.enqueue_card",
          "core.note.read",
          "core.note.open",
          "core.note.stage_draft",
          "outbox.enqueue_praxis_trigger",
          "mtls.engine_rpc",
          "export.static_bundle",
          "export.tlp_feed",
          "oikos_egress_fetch");

  /** Fail-closed Archetype-to-Capability matrix (ADR-0013 §3). */
  public static final Map<String, Set<String>> ARCHETYPE_CAPABILITY_MATRIX =
      Map.of(
          "surface",
          Set.of(
              "ui.hub_panel",
              "ui.viewkit_canvas",
              "inbox.enqueue_card",
              "core.note.read",
              "core.note.open",
              "core.note.stage_draft",
              "outbox.enqueue_praxis_trigger"),
          "block",
          Set.of("ui.markdown_fence", "core.note.read", "core.note.open"),
          "card",
          Set.of(
              "inbox.emit_signed_decision",
              "core.note.read",
              "core.note.open",
              "outbox.enqueue_praxis_trigger"),
          "bridge",
          Set.of("mtls.engine_rpc", "outbox.enqueue_praxis_trigger", "inbox.enqueue_card"),
          "ingest",
          Set.of(
              "core.note.read",
              "core.note.open",
              "core.note.stage_draft",
              "inbox.enqueue_card",
              "oikos_egress_fetch"),
          "publish",
          Set.of(
              "core.note.read",
              "core.note.open",
              "export.static_bundle",
              "export.tlp_feed",
              "oikos_egress_fetch"),
          "hook",
          Set.of("outbox.enqueue_praxis_trigger", "inbox.enqueue_card"));

  private static final Pattern PLUGIN_ID =
      Pattern.compile("^[a-z][a-z0-9_]*\\.[a-z][a-z0-9_-]{1,127}$");
  private static final Pattern SEMVER =
      Pattern.compile(
          "^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?$");
  private static final Pattern ENGINE_BRIDGE_SCOPE =
      Pattern.compile("^(noesis|chora|praxis|metron|basanos|morphe|logos|laplace):[a-z0-9_*:-]+$");
  private static final Pattern ADR_REF = Pattern.compile("^ADR-\\d{3,4}$");
  private static final Pattern ROUTE = Pattern.compile("^/app/[a-z0-9/_-]+$");
  private static final Pattern SHA256_DIGEST = Pattern.compile("^sha256:[0-9a-f]{64}$");
  private static final Pattern PINNED_OCI_REF =
      Pattern.compile(
          "^[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[0-9]+)?(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)+@sha256:[0-9a-f]{64}$");
  private static final Pattern FQDN_HOST =
      Pattern.compile("^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$");
  private static final Pattern PRIVATE_OR_LOCAL_HOST =
      Pattern.compile(
          "(?i)^(?:localhost|.*\\.(?:local|lan|home|internal|localhost|ts\\.net|home\\.arpa))$");

  private static final ObjectMapper STRICT_JSON =
      new ObjectMapper()
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
          .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
          .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES);

  private final Map<String, PluginTaxonomyManifest> registry = new ConcurrentHashMap<>();

  public PluginTaxonomyValidator() {}

  /** Parses raw JSON strictly (rejecting unknown fields and trailing tokens). */
  public static PluginTaxonomyManifest parse(String json) {
    if (json == null || json.isBlank()) {
      throw new IllegalArgumentException("Plugin taxonomy manifest must not be blank.");
    }
    if (json.length() > MAX_MANIFEST_CHARS) {
      throw new IllegalArgumentException(
          "Plugin taxonomy manifest exceeds " + MAX_MANIFEST_CHARS + " characters.");
    }
    try {
      return STRICT_JSON.readValue(json, PluginTaxonomyManifest.class);
    } catch (JsonProcessingException failure) {
      throw new IllegalArgumentException(
          "Malformed modulo.plugin-v1 manifest: " + failure.getOriginalMessage(), failure);
    }
  }

  /**
   * Validates a parsed manifest against ADR-0013 rules. Returns an empty list iff the manifest is
   * admissible.
   */
  public List<String> validate(PluginTaxonomyManifest manifest) {
    if (manifest == null) {
      return List.of("Manifest is null.");
    }
    List<String> problems = new ArrayList<>();

    if (manifest.schema() != null && !PluginTaxonomyManifest.SCHEMA_ID.equals(manifest.schema())) {
      problems.add("$schema must equal \"" + PluginTaxonomyManifest.SCHEMA_ID + "\".");
    }
    if (!PluginTaxonomyManifest.MANIFEST_API_V1.equals(manifest.manifestApi())) {
      problems.add("manifest_api must be \"" + PluginTaxonomyManifest.MANIFEST_API_V1 + "\".");
    }
    if (manifest.id() == null || !PLUGIN_ID.matcher(manifest.id()).matches()) {
      problems.add("id \"" + manifest.id() + "\" must match <domain>.<name> lowercase format.");
    }
    if (manifest.version() == null || !SEMVER.matcher(manifest.version()).matches()) {
      problems.add("version \"" + manifest.version() + "\" must be valid SemVer.");
    }
    if (manifest.title() == null || manifest.title().isBlank() || manifest.title().length() > 120) {
      problems.add("title is required and must be at most 120 characters.");
    }
    if (manifest.description() != null && manifest.description().length() > 500) {
      problems.add("description must be at most 500 characters.");
    }
    if (manifest.offHoursVisible() == null) {
      problems.add("off_hours_visible is required.");
    }
    if (manifest.ownerIsolationVerified() == null) {
      problems.add("owner_isolation_verified is required.");
    }

    // Axis 1: Archetype
    boolean validArchetype = manifest.archetype() != null && ARCHETYPES.contains(manifest.archetype());
    if (!validArchetype) {
      problems.add("archetype \"" + manifest.archetype() + "\" is not one of " + ARCHETYPES + ".");
    }

    // Axis 2: Hub
    boolean validHub = manifest.hub() != null && HUBS.contains(manifest.hub());
    if (!validHub) {
      problems.add("hub \"" + manifest.hub() + "\" is not one of " + HUBS + ".");
    }

    // Axis 3: Storage & max_exposure
    if (manifest.storage() == null || !STORAGES.contains(manifest.storage())) {
      problems.add("storage \"" + manifest.storage() + "\" is not one of " + STORAGES + ".");
    }
    if (manifest.maxExposure() == null || !MAX_EXPOSURES.contains(manifest.maxExposure())) {
      problems.add(
          "max_exposure \"" + manifest.maxExposure() + "\" is not one of " + MAX_EXPOSURES + ".");
    }

    // Axis 4: Runtime (explicitly reject "core")
    if ("core".equals(manifest.runtime())) {
      problems.add("runtime \"core\" is forbidden: core primitives are not plugins (ADR-0013 Axis 4).");
    } else if (manifest.runtime() == null || !RUNTIMES.contains(manifest.runtime())) {
      problems.add("runtime \"" + manifest.runtime() + "\" must be first_party or sandboxed_kata.");
    }

    // Route & nav_order optional checks
    if (manifest.route() != null && !ROUTE.matcher(manifest.route()).matches()) {
      problems.add("route \"" + manifest.route() + "\" must start with /app/.");
    }
    if (manifest.navOrder() != null && (manifest.navOrder() < 0 || manifest.navOrder() > 10000)) {
      problems.add("nav_order must be between 0 and 10000.");
    }

    // Engine bridge scope format + media hub zero-Noesis invariant
    Set<String> seenBridges = new HashSet<>();
    for (String scope : manifest.engineBridges()) {
      if (scope == null || !ENGINE_BRIDGE_SCOPE.matcher(scope).matches()) {
        problems.add("Invalid engine_bridges scope \"" + scope + "\".");
      } else if (!seenBridges.add(scope)) {
        problems.add("Duplicate engine_bridges scope \"" + scope + "\".");
      }
      if ("media".equals(manifest.hub()) && scope != null && scope.startsWith("noesis:")) {
        problems.add("Media hub plugin cannot declare Noesis bridge scope \"" + scope + "\" (MODULO-INV-04).");
      }
    }

    // Closed capability vocabulary + fail-closed Archetype-to-Capability matrix
    Set<String> seenCaps = new HashSet<>();
    Set<String> allowedCaps =
        validArchetype ? ARCHETYPE_CAPABILITY_MATRIX.get(manifest.archetype()) : Set.of();
    for (String cap : manifest.capabilities()) {
      if (cap == null || !CAPABILITIES.contains(cap)) {
        problems.add("Unknown capability \"" + cap + "\" (fail-closed vocabulary).");
        continue;
      }
      if (!seenCaps.add(cap)) {
        problems.add("Duplicate capability \"" + cap + "\".");
      }
      if (validArchetype && !allowedCaps.contains(cap)) {
        problems.add(
            "Archetype \""
                + manifest.archetype()
                + "\" is forbidden from declaring capability \""
                + cap
                + "\".");
      }
    }

    // Archetype-specific structural invariants
    if (validArchetype && validHub) {
      switch (manifest.archetype()) {
        case "surface", "block" -> {
          if ("platform".equals(manifest.hub())) {
            problems.add(
                "UI archetype \"" + manifest.archetype() + "\" must mount in one of the 6 UI hubs, not platform.");
          }
        }
        case "card" -> {
          if (!"inbox".equals(manifest.hub())) {
            problems.add("Archetype \"card\" must mount strictly in hub \"inbox\".");
          }
        }
        case "bridge" -> {
          if (!"platform".equals(manifest.hub())) {
            problems.add("Archetype \"bridge\" must declare hub \"platform\".");
          }
          if (!"stateless_projector".equals(manifest.storage())) {
            problems.add("Archetype \"bridge\" must use storage \"stateless_projector\".");
          }
          if (!"first_party".equals(manifest.runtime())) {
            problems.add("Archetype \"bridge\" must use runtime \"first_party\".");
          }
          if (!manifest.capabilities().contains("mtls.engine_rpc")) {
            problems.add("Archetype \"bridge\" must declare capability \"mtls.engine_rpc\".");
          }
        }
        case "hook" -> {
          if (!"platform".equals(manifest.hub())) {
            problems.add("Archetype \"hook\" must declare hub \"platform\".");
          }
        }
        default -> {
          // ingest and publish may target any functional hub or platform
        }
      }
    }

    // isolated_schema ADR & RLS guard
    if ("isolated_schema".equals(manifest.storage())) {
      if (!"first_party".equals(manifest.runtime())) {
        problems.add("storage \"isolated_schema\" is forbidden for non-first_party runtimes.");
      }
      if (!manifest.isOwnerIsolationVerified()) {
        problems.add("storage \"isolated_schema\" requires owner_isolation_verified = true.");
      }
      if (manifest.adrReference() == null || !ADR_REF.matcher(manifest.adrReference()).matches()) {
        problems.add("storage \"isolated_schema\" requires a valid adr_reference (e.g., ADR-0011).");
      }
    }

    // sandboxed_kata admission constraints (ADR-0013 Axis 4 / MODULO-223)
    if ("sandboxed_kata".equals(manifest.runtime())) {
      if (manifest.capabilities().contains("mtls.engine_rpc")) {
        problems.add("sandboxed_kata plugins may never declare capability \"mtls.engine_rpc\".");
      }
      if (manifest.sandbox() == null) {
        problems.add("sandboxed_kata runtime requires a \"sandbox\" isolation block.");
      } else {
        validateSandbox(manifest, manifest.sandbox(), problems);
      }
    }

    return List.copyOf(problems);
  }

  private void validateSandbox(
      PluginTaxonomyManifest manifest, PluginTaxonomyManifest.SandboxSpec sandbox, List<String> problems) {
    if (sandbox.runtimeClass() != null && !"kata-clh".equals(sandbox.runtimeClass())) {
      problems.add("sandbox.runtime_class must be \"kata-clh\".");
    }
    if (sandbox.imageReference() == null || !PINNED_OCI_REF.matcher(sandbox.imageReference()).matches()) {
      problems.add("sandbox.image_reference must be pinned by @sha256:<64-hex> digest.");
    }
    if (sandbox.imageDigest() == null || !SHA256_DIGEST.matcher(sandbox.imageDigest()).matches()) {
      problems.add("sandbox.image_digest must match sha256:<64-hex>.");
    } else if (sandbox.imageReference() != null
        && sandbox.imageReference().contains("@")
        && !sandbox.imageReference().endsWith("@" + sandbox.imageDigest())) {
      problems.add("sandbox.image_reference digest does not match sandbox.image_digest.");
    }

    var att = sandbox.signatureAttestation();
    if (att == null) {
      problems.add("sandbox.signature_attestation is required for sandboxed_kata plugins.");
    } else {
      if (att.cosignBundleDigest() == null || !SHA256_DIGEST.matcher(att.cosignBundleDigest()).matches()) {
        problems.add("sandbox.signature_attestation.cosign_bundle_digest must match sha256:<64-hex>.");
      }
      if (att.signingIdentity() == null || att.signingIdentity().isBlank()) {
        problems.add("sandbox.signature_attestation.signing_identity is required.");
      }
      if (att.oidcIssuer() == null || !att.oidcIssuer().startsWith("https://")) {
        problems.add("sandbox.signature_attestation.oidc_issuer must be an https:// URL.");
      }
      if (!Boolean.TRUE.equals(att.kyvernoPolicyVerified())) {
        problems.add("sandbox.signature_attestation.kyverno_policy_verified must be true.");
      }
    }

    if (!sandbox.hostMounts().isEmpty()) {
      problems.add("sandbox.host_mounts must be empty (zero host mounts permitted).");
    }

    if (!sandbox.egressAllowlist().isEmpty() && !manifest.hasCapability("oikos_egress_fetch")) {
      problems.add("sandbox.egress_allowlist requires capability \"oikos_egress_fetch\".");
    }
    for (String domain : sandbox.egressAllowlist()) {
      if (domain == null
          || !FQDN_HOST.matcher(domain).matches()
          || PRIVATE_OR_LOCAL_HOST.matcher(domain).matches()) {
        problems.add("sandbox.egress_allowlist entry \"" + domain + "\" is not an allowed public FQDN.");
      }
    }
  }

  /** Validates raw manifest JSON and throws {@link PluginException} if invalid. */
  public PluginTaxonomyManifest parseAndValidate(String json) throws PluginException {
    PluginTaxonomyManifest manifest;
    try {
      manifest = parse(json);
    } catch (IllegalArgumentException invalid) {
      throw new PluginException(invalid.getMessage(), invalid);
    }
    List<String> problems = validate(manifest);
    if (!problems.isEmpty()) {
      throw new PluginException(
          "Plugin taxonomy manifest \""
              + manifest.id()
              + "\" failed ADR-0013 validation: "
              + String.join(" ", problems));
    }
    return manifest;
  }

  /** Registers a validated manifest into the in-memory taxonomy registry. */
  public void register(PluginTaxonomyManifest manifest) throws PluginException {
    List<String> problems = validate(manifest);
    if (!problems.isEmpty()) {
      throw new PluginException(
          "Refusing to register invalid plugin manifest \""
              + (manifest == null ? "null" : manifest.id())
              + "\": "
              + String.join(" ", problems));
    }
    registry.put(manifest.id(), manifest);
  }

  /**
   * Discovers, parses, validates, and registers every {@code plugin.manifest.json} under the given
   * plugins root directory (e.g. {@code shared/plugins}). Fails closed if any manifest is invalid.
   */
  public Map<String, PluginTaxonomyManifest> loadDirectory(Path pluginsRoot) throws PluginException {
    if (pluginsRoot == null || !Files.isDirectory(pluginsRoot)) {
      return Map.of();
    }
    List<Path> manifestFiles;
    try (Stream<Path> walk = Files.walk(pluginsRoot, 3)) {
      manifestFiles =
          walk.filter(Files::isRegularFile)
              .filter(p -> "plugin.manifest.json".equals(p.getFileName().toString()))
              .sorted()
              .toList();
    } catch (IOException failure) {
      throw new PluginException("Unable to scan plugin manifests under " + pluginsRoot, failure);
    }

    Map<String, PluginTaxonomyManifest> loaded = new LinkedHashMap<>();
    List<String> errors = new ArrayList<>();
    for (Path file : manifestFiles) {
      try {
        String content = Files.readString(file, StandardCharsets.UTF_8);
        PluginTaxonomyManifest manifest = parse(content);
        List<String> problems = new ArrayList<>(validate(manifest));
        String folderName = file.getParent() == null ? "" : file.getParent().getFileName().toString();
        if (!folderName.equals(manifest.id())) {
          problems.add(
              "Manifest directory \"" + folderName + "\" must match manifest id \"" + manifest.id() + "\".");
        }
        if (loaded.containsKey(manifest.id())) {
          problems.add("Duplicate plugin manifest id \"" + manifest.id() + "\".");
        }
        if (!problems.isEmpty()) {
          errors.add(file + ": " + String.join(" ", problems));
        } else {
          loaded.put(manifest.id(), manifest);
        }
      } catch (Exception failure) {
        errors.add(file + ": " + failure.getMessage());
      }
    }

    if (!errors.isEmpty()) {
      throw new PluginException(
          "ADR-0013 taxonomy validation failed for "
              + errors.size()
              + " manifest(s): "
              + String.join("; ", errors));
    }

    registry.putAll(loaded);
    logger.info("Validated and registered {} modulo.plugin-v1 manifests from {}", loaded.size(), pluginsRoot);
    return Collections.unmodifiableMap(loaded);
  }

  /** Auto-discovers {@code shared/plugins} relative to the working directory when present. */
  public Map<String, PluginTaxonomyManifest> loadDefaultDirectory() throws PluginException {
    for (Path candidate : List.of(Path.of("shared/plugins"), Path.of("../shared/plugins"))) {
      if (Files.isDirectory(candidate)) {
        return loadDirectory(candidate);
      }
    }
    return Map.of();
  }

  public Optional<PluginTaxonomyManifest> find(String pluginId) {
    return pluginId == null ? Optional.empty() : Optional.ofNullable(registry.get(pluginId));
  }

  public Map<String, PluginTaxonomyManifest> allRegistered() {
    return Collections.unmodifiableMap(registry);
  }

  public static boolean isCapabilityAllowed(String archetype, String capability) {
    Set<String> allowed = archetype == null ? null : ARCHETYPE_CAPABILITY_MATRIX.get(archetype);
    return allowed != null && allowed.contains(capability);
  }
}
