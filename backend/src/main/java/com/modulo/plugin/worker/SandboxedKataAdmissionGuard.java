package com.modulo.plugin.worker;

import com.modulo.plugin.api.PluginException;
import com.modulo.plugin.manifest.PluginTaxonomyManifest;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import com.modulo.plugin.trust.KataCapabilityProxyPolicy;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * ADR-0013 (MODULO-223) fail-closed admission guard for {@code runtime = "sandboxed_kata"}
 * workloads executed inside Oikos Kata micro-VMs ({@code kata-clh}).
 *
 * <p>Enforces five non-negotiable isolation invariants:
 * <ol>
 *   <li>Explicit {@code capabilities} declared and allowed by the Archetype-to-Capability matrix
 *       (zero {@code mtls.engine_rpc}).</li>
 *   <li>Pinned, signed OCI image reference ({@code @sha256:...} digest + verified cosign/Kyverno
 *       attestation metadata; tag-only or unsigned references rejected fail-closed).</li>
 *   <li>Zero host mounts ({@code host_mounts} empty and forbidden in runtime config).</li>
 *   <li>Zero direct PostgreSQL credentials ({@code storage = "isolated_schema"} forbidden and
 *       launch config scrubbed).</li>
 *   <li>Zero raw egress (only explicitly allowlisted public FQDN {@code oikos_egress_fetch}
 *       domains; raw IPs, wildcards, private hosts, and unlisted domains rejected).</li>
 * </ol>
 */
@Component
public class SandboxedKataAdmissionGuard {

  public static final String REQUIRED_RUNTIME_CLASS = "kata-clh";

  private static final Pattern SHA256_DIGEST = Pattern.compile("^sha256:[0-9a-f]{64}$");
  private static final Pattern PINNED_OCI_REF =
      Pattern.compile(
          "^[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[0-9]+)?(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)+@sha256:[0-9a-f]{64}$");

  private final PluginTaxonomyValidator taxonomyValidator;
  private final KataCapabilityProxyPolicy proxyPolicy;

  public SandboxedKataAdmissionGuard(
      PluginTaxonomyValidator taxonomyValidator, KataCapabilityProxyPolicy proxyPolicy) {
    this.taxonomyValidator = taxonomyValidator;
    this.proxyPolicy = proxyPolicy;
  }

  public record AdmissionDecision(
      String pluginId,
      String runtimeClass,
      String pinnedImageReference,
      String imageDigest,
      Set<String> grantedCapabilities,
      Set<String> allowedEgressDomains) {}

  public AdmissionDecision admit(PluginTaxonomyManifest manifest) throws PluginException {
    return admit(manifest, Map.of());
  }

  /**
   * Evaluates a {@code sandboxed_kata} plugin manifest and launch configuration fail-closed.
   *
   * @throws PluginException on any isolation, signing, capability, storage, or egress violation
   */
  public AdmissionDecision admit(
      PluginTaxonomyManifest manifest, Map<String, ?> runtimeConfig) throws PluginException {
    if (manifest == null) {
      throw new PluginException("Kata admission refused: manifest is null.");
    }
    if (!"sandboxed_kata".equals(manifest.runtime())) {
      throw new PluginException(
          "Kata admission refused: expected runtime=\"sandboxed_kata\" (got \""
              + manifest.runtime()
              + "\").");
    }

    // 1. Zero direct PostgreSQL credentials: isolated_schema is strictly forbidden.
    if ("isolated_schema".equals(manifest.storage())) {
      throw new PluginException(
          "Kata admission refused: storage=\"isolated_schema\" is forbidden for sandboxed_kata plugins (zero direct PostgreSQL credentials).");
    }
    proxyPolicy.assertRuntimeConfigSanitized(runtimeConfig);

    // 2. Zero mtls.engine_rpc & full ADR-0013 taxonomy / capability matrix validation.
    if (manifest.hasCapability("mtls.engine_rpc")) {
      throw new PluginException(
          "Kata admission refused: sandboxed_kata plugin \""
              + manifest.id()
              + "\" cannot request capability \"mtls.engine_rpc\".");
    }
    List<String> problems = taxonomyValidator.validate(manifest);
    if (!problems.isEmpty()) {
      throw new PluginException(
          "Kata admission refused for \""
              + manifest.id()
              + "\": "
              + String.join(" ", problems));
    }

    // Verify every capability via proxy policy
    for (String capability : manifest.capabilities()) {
      proxyPolicy.assertCapabilityAllowed(manifest, capability);
    }

    // 3. Sandbox block, runtime_class, pinned signed OCI image, and zero host mounts.
    var sandbox = manifest.sandbox();
    if (sandbox == null) {
      throw new PluginException("Kata admission refused: missing sandbox isolation specification.");
    }
    String runtimeClass =
        sandbox.runtimeClass() == null ? REQUIRED_RUNTIME_CLASS : sandbox.runtimeClass();
    if (!REQUIRED_RUNTIME_CLASS.equals(runtimeClass)) {
      throw new PluginException(
          "Kata admission refused: runtime_class must be \""
              + REQUIRED_RUNTIME_CLASS
              + "\" (got \""
              + runtimeClass
              + "\").");
    }

    if (sandbox.imageReference() == null || !PINNED_OCI_REF.matcher(sandbox.imageReference()).matches()) {
      throw new PluginException(
          "Kata admission refused: image_reference must be pinned by @sha256:<64-hex> digest (tag-only references are forbidden).");
    }
    if (sandbox.imageDigest() == null || !SHA256_DIGEST.matcher(sandbox.imageDigest()).matches()) {
      throw new PluginException("Kata admission refused: image_digest must be a valid sha256 digest.");
    }
    if (!sandbox.imageReference().endsWith("@" + sandbox.imageDigest())) {
      throw new PluginException(
          "Kata admission refused: image_reference digest does not match image_digest.");
    }

    var attestation = sandbox.signatureAttestation();
    if (attestation == null
        || !Boolean.TRUE.equals(attestation.kyvernoPolicyVerified())
        || attestation.cosignBundleDigest() == null
        || !SHA256_DIGEST.matcher(attestation.cosignBundleDigest()).matches()
        || attestation.signingIdentity() == null
        || attestation.signingIdentity().isBlank()
        || attestation.oidcIssuer() == null
        || !attestation.oidcIssuer().startsWith("https://")) {
      throw new PluginException(
          "Kata admission refused: verified cosign/Kyverno image signature attestation is required.");
    }

    if (!sandbox.hostMounts().isEmpty()) {
      throw new PluginException(
          "Kata admission refused: host_mounts must be empty (found "
              + sandbox.hostMounts().size()
              + " forbidden host mount(s)).");
    }

    // 4. Zero raw egress: validate allowlist strictly.
    if (!sandbox.egressAllowlist().isEmpty() && !manifest.hasCapability("oikos_egress_fetch")) {
      throw new PluginException(
          "Kata admission refused: egress_allowlist is non-empty without granted capability \"oikos_egress_fetch\".");
    }
    for (String domain : sandbox.egressAllowlist()) {
      if (!KataCapabilityProxyPolicy.isValidEgressDomain(domain)) {
        throw new PluginException(
            "Kata admission refused: egress_allowlist entry \""
                + domain
                + "\" is forbidden (only public FQDNs allowed; raw IPs, wildcards, and private hosts are rejected).");
      }
    }

    Set<String> normalizedDomains =
        sandbox.egressAllowlist().stream()
            .map(d -> d.trim().toLowerCase(Locale.ROOT))
            .collect(java.util.stream.Collectors.toUnmodifiableSet());

    return new AdmissionDecision(
        manifest.id(),
        runtimeClass,
        sandbox.imageReference(),
        sandbox.imageDigest(),
        Set.copyOf(manifest.capabilities()),
        normalizedDomains);
  }

  /** Runtime egress proxy check delegating to {@link KataCapabilityProxyPolicy}. */
  public void assertEgressAllowed(PluginTaxonomyManifest manifest, String targetUrl)
      throws PluginException {
    proxyPolicy.assertEgressAllowed(manifest, targetUrl);
  }

  /** Runtime capability invocation check delegating to {@link KataCapabilityProxyPolicy}. */
  public void assertCapabilityAllowed(PluginTaxonomyManifest manifest, String capability)
      throws PluginException {
    proxyPolicy.assertCapabilityAllowed(manifest, capability);
  }
}
