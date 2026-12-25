package com.modulo.plugin.worker;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.plugin.api.PluginException;
import com.modulo.plugin.manifest.PluginTaxonomyManifest;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import com.modulo.plugin.trust.KataCapabilityProxyPolicy;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * ADR-0013 (MODULO-223) sabotage suite for {@link SandboxedKataAdmissionGuard} and
 * {@link KataCapabilityProxyPolicy}.
 */
class SandboxedKataAdmissionGuardTest {

  private static final String VALID_DIGEST =
      "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  private static final String VALID_BUNDLE_DIGEST =
      "sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
  private static final String VALID_IMAGE = "ghcr.io/krasforge/modulo-rss-ingest@" + VALID_DIGEST;

  private final PluginTaxonomyValidator validator = new PluginTaxonomyValidator();
  private final KataCapabilityProxyPolicy proxyPolicy = new KataCapabilityProxyPolicy();
  private final SandboxedKataAdmissionGuard guard =
      new SandboxedKataAdmissionGuard(validator, proxyPolicy);

  private static PluginTaxonomyManifest validKataIngest(
      String storage,
      List<String> capabilities,
      PluginTaxonomyManifest.SandboxSpec sandbox) {
    return new PluginTaxonomyManifest(
        PluginTaxonomyManifest.SCHEMA_ID,
        PluginTaxonomyManifest.MANIFEST_API_V1,
        "community.rss_feed_ingest",
        "1.2.0",
        "Community RSS Feed Importer",
        "Sandboxed third-party RSS feed importer running in Kata micro-VM.",
        "ingest",
        "knowledge",
        Boolean.TRUE,
        "sandboxed_kata",
        storage,
        "personal_private",
        List.of(),
        capabilities,
        Boolean.FALSE,
        Boolean.TRUE,
        null,
        null,
        100,
        sandbox);
  }

  private static PluginTaxonomyManifest.SandboxSpec validSandbox(
      List<String> hostMounts, List<String> egressAllowlist) {
    return new PluginTaxonomyManifest.SandboxSpec(
        "kata-clh",
        VALID_IMAGE,
        VALID_DIGEST,
        new PluginTaxonomyManifest.SignatureAttestation(
            VALID_BUNDLE_DIGEST,
            "https://github.com/krasforge/modulo-rss-ingest/.github/workflows/release.yml@refs/tags/v1.2.0",
            "https://token.actions.githubusercontent.com",
            Boolean.TRUE),
        hostMounts,
        egressAllowlist);
  }

  @Test
  void admitsCompliantSandboxedKataManifestAndEnforcesAllowlistedHttpsEgress() throws Exception {
    PluginTaxonomyManifest manifest =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft", "inbox.enqueue_card", "oikos_egress_fetch"),
            validSandbox(List.of(), List.of("feeds.example.org", "api.arxiv.org")));

    SandboxedKataAdmissionGuard.AdmissionDecision decision =
        guard.admit(manifest, Map.of("feedIntervalMinutes", "30"));

    assertEquals("community.rss_feed_ingest", decision.pluginId());
    assertEquals("kata-clh", decision.runtimeClass());
    assertEquals(VALID_IMAGE, decision.pinnedImageReference());
    assertEquals(Set.of("feeds.example.org", "api.arxiv.org"), decision.allowedEgressDomains());

    assertDoesNotThrow(() -> guard.assertEgressAllowed(manifest, "https://feeds.example.org/atom.xml"));
    assertDoesNotThrow(() -> guard.assertCapabilityAllowed(manifest, "core.note.stage_draft"));
  }

  @Test
  void rejectsMtlsEngineRpcAndArchetypeCapabilityEscalation() {
    // Sabotage 1: sandboxed_kata requesting mtls.engine_rpc
    PluginTaxonomyManifest mtlsSabotage =
        validKataIngest(
            "stateless_projector",
            List.of("core.note.stage_draft", "mtls.engine_rpc"),
            validSandbox(List.of(), List.of()));
    PluginException mtlsEx = assertThrows(PluginException.class, () -> guard.admit(mtlsSabotage));
    assertTrue(mtlsEx.getMessage().contains("mtls.engine_rpc"), mtlsEx.getMessage());

    // Sabotage 2: ingest requesting export.static_bundle (archetype matrix violation)
    PluginTaxonomyManifest matrixSabotage =
        validKataIngest(
            "stateless_projector",
            List.of("core.note.stage_draft", "export.static_bundle"),
            validSandbox(List.of(), List.of()));
    PluginException matrixEx = assertThrows(PluginException.class, () -> guard.admit(matrixSabotage));
    assertTrue(matrixEx.getMessage().contains("export.static_bundle"), matrixEx.getMessage());

    // Sabotage 3: runtime proxy denies undeclared capability even on admitted manifest
    PluginTaxonomyManifest clean =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft"),
            validSandbox(List.of(), List.of()));
    assertThrows(PluginException.class, () -> guard.assertCapabilityAllowed(clean, "inbox.enqueue_card"));
    assertThrows(PluginException.class, () -> guard.assertCapabilityAllowed(clean, "mtls.engine_rpc"));
  }

  @Test
  void rejectsTagOnlyOrUnsignedOrUnattestedOciImages() {
    // Tag-only image reference (mutable :latest)
    var tagOnly =
        new PluginTaxonomyManifest.SandboxSpec(
            "kata-clh",
            "ghcr.io/krasforge/modulo-rss-ingest:latest",
            VALID_DIGEST,
            validSandbox(List.of(), List.of()).signatureAttestation(),
            List.of(),
            List.of());
    assertThrows(
        PluginException.class,
        () -> guard.admit(validKataIngest("plugin_state_v1", List.of("core.note.stage_draft"), tagOnly)));

    // Mismatched image_digest
    var mismatchedDigest =
        new PluginTaxonomyManifest.SandboxSpec(
            "kata-clh",
            VALID_IMAGE,
            VALID_BUNDLE_DIGEST,
            validSandbox(List.of(), List.of()).signatureAttestation(),
            List.of(),
            List.of());
    assertThrows(
        PluginException.class,
        () -> guard.admit(validKataIngest("plugin_state_v1", List.of("core.note.stage_draft"), mismatchedDigest)));

    // Missing attestation
    var unsigned =
        new PluginTaxonomyManifest.SandboxSpec(
            "kata-clh", VALID_IMAGE, VALID_DIGEST, null, List.of(), List.of());
    assertThrows(
        PluginException.class,
        () -> guard.admit(validKataIngest("plugin_state_v1", List.of("core.note.stage_draft"), unsigned)));

    // Unverified Kyverno policy
    var unverifiedKyverno =
        new PluginTaxonomyManifest.SandboxSpec(
            "kata-clh",
            VALID_IMAGE,
            VALID_DIGEST,
            new PluginTaxonomyManifest.SignatureAttestation(
                VALID_BUNDLE_DIGEST, "signer@example.org", "https://issuer.example.org", Boolean.FALSE),
            List.of(),
            List.of());
    assertThrows(
        PluginException.class,
        () -> guard.admit(validKataIngest("plugin_state_v1", List.of("core.note.stage_draft"), unverifiedKyverno)));
  }

  @Test
  void rejectsHostMountsAndNonKataRuntimeClass() {
    // Forbidden host mounts in manifest
    for (String mount : List.of("/var/run/docker.sock", "/etc/passwd", "/")) {
      PluginTaxonomyManifest withMount =
          validKataIngest(
              "plugin_state_v1",
              List.of("core.note.stage_draft"),
              validSandbox(List.of(mount), List.of()));
      PluginException ex = assertThrows(PluginException.class, () -> guard.admit(withMount));
      assertTrue(ex.getMessage().contains("host_mounts"), ex.getMessage());
    }

    // Forbidden host mounts smuggled in runtime launch config
    PluginTaxonomyManifest clean =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft"),
            validSandbox(List.of(), List.of()));
    assertThrows(
        PluginException.class,
        () -> guard.admit(clean, Map.of("volumes", List.of("/var/run/docker.sock:/var/run/docker.sock"))));

    // Forbidden runtime_class (runc)
    var runcSandbox =
        new PluginTaxonomyManifest.SandboxSpec(
            "runc",
            VALID_IMAGE,
            VALID_DIGEST,
            validSandbox(List.of(), List.of()).signatureAttestation(),
            List.of(),
            List.of());
    assertThrows(
        PluginException.class,
        () -> guard.admit(validKataIngest("plugin_state_v1", List.of("core.note.stage_draft"), runcSandbox)));
  }

  @Test
  void rejectsIsolatedSchemaAndDirectPostgresCredentials() {
    // storage = isolated_schema is strictly forbidden for sandboxed_kata
    PluginTaxonomyManifest isolatedSchema =
        new PluginTaxonomyManifest(
            PluginTaxonomyManifest.SCHEMA_ID,
            PluginTaxonomyManifest.MANIFEST_API_V1,
            "community.direct_db_plugin",
            "1.0.0",
            "Rogue DB Plugin",
            null,
            "ingest",
            "knowledge",
            Boolean.TRUE,
            "sandboxed_kata",
            "isolated_schema",
            "personal_private",
            List.of(),
            List.of("core.note.stage_draft"),
            Boolean.FALSE,
            Boolean.TRUE,
            "ADR-0011",
            null,
            100,
            validSandbox(List.of(), List.of()));
    PluginException dbSchemaEx = assertThrows(PluginException.class, () -> guard.admit(isolatedSchema));
    assertTrue(dbSchemaEx.getMessage().contains("isolated_schema"), dbSchemaEx.getMessage());

    // Direct PostgreSQL credentials in launch config
    PluginTaxonomyManifest clean =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft"),
            validSandbox(List.of(), List.of()));
    for (Map<String, String> badConfig : List.of(
        Map.of("DATABASE_URL", "postgres://modulo:secret@db:5432/modulo"),
        Map.of("PGPASSWORD", "hunter2"),
        Map.of("SPRING_DATASOURCE_URL", "jdbc:postgresql://localhost:5432/modulo"),
        Map.of("custom_dsn", "postgresql://user:pass@10.0.0.5/modulo"))) {
      PluginException ex = assertThrows(PluginException.class, () -> guard.admit(clean, badConfig));
      assertTrue(ex.getMessage().contains("PostgreSQL"), ex.getMessage());
    }
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "*",
      "*.example.org",
      "1.1.1.1",
      "169.254.169.254",
      "127.0.0.1",
      "[::1]",
      "localhost",
      "postgres.internal",
      "noesis.local",
      "https://feeds.example.org"
  })
  void rejectsRawIpsWildcardsAndPrivateHostsInEgressAllowlist(String badDomain) {
    PluginTaxonomyManifest manifest =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft", "oikos_egress_fetch"),
            validSandbox(List.of(), List.of(badDomain)));
    assertThrows(PluginException.class, () -> guard.admit(manifest), "Should reject: " + badDomain);
  }

  @Test
  void rejectsUnlistedEgressNonHttpsAndEgressWithoutCapability() {
    // Allowlist declared without oikos_egress_fetch capability
    PluginTaxonomyManifest missingCap =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft"),
            validSandbox(List.of(), List.of("feeds.example.org")));
    assertThrows(PluginException.class, () -> guard.admit(missingCap));
    assertThrows(
        PluginException.class,
        () -> guard.assertEgressAllowed(missingCap, "https://feeds.example.org/atom.xml"));

    // Admitted manifest with narrow allowlist cannot reach unlisted domains, raw IPs, or plain HTTP
    PluginTaxonomyManifest admitted =
        validKataIngest(
            "plugin_state_v1",
            List.of("core.note.stage_draft", "oikos_egress_fetch"),
            validSandbox(List.of(), List.of("feeds.example.org")));

    for (String forbiddenUrl : List.of(
        "https://evil.exfil.example.net/dump",
        "http://feeds.example.org/atom.xml",
        "https://169.254.169.254/latest/meta-data/",
        "https://[::1]/admin",
        "https://noesis.internal/api/kb",
        "https://user:pass@feeds.example.org/atom.xml")) {
      assertThrows(
          PluginException.class,
          () -> guard.assertEgressAllowed(admitted, forbiddenUrl),
          "Should deny egress to " + forbiddenUrl);
    }
  }
}
