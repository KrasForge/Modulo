package com.modulo.plugin.manifest;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

/**
 * Canonical ADR-0013 four-axis plugin manifest ({@code modulo.plugin-v1}).
 *
 * <p>Every plugin in Modulo declares its primary {@code archetype}, {@code hub}, {@code storage} +
 * {@code max_exposure} custody contract, {@code runtime} trust tier, and closed capability set.
 */
public record PluginTaxonomyManifest(
    @JsonProperty("$schema") String schema,
    @JsonProperty(value = "manifest_api", required = true) String manifestApi,
    @JsonProperty(required = true) String id,
    @JsonProperty(required = true) String version,
    @JsonProperty(required = true) String title,
    String description,
    @JsonProperty(required = true) String archetype,
    @JsonProperty(required = true) String hub,
    @JsonProperty(value = "off_hours_visible", required = true) Boolean offHoursVisible,
    @JsonProperty(required = true) String runtime,
    @JsonProperty(required = true) String storage,
    @JsonProperty(value = "max_exposure", required = true) String maxExposure,
    @JsonProperty("engine_bridges") List<String> engineBridges,
    @JsonProperty(required = true) List<String> capabilities,
    @JsonProperty("replaces_blueprint") Boolean replacesBlueprint,
    @JsonProperty(value = "owner_isolation_verified", required = true) Boolean ownerIsolationVerified,
    @JsonProperty("adr_reference") String adrReference,
    String route,
    @JsonProperty("nav_order") Integer navOrder,
    SandboxSpec sandbox) {

  public static final String MANIFEST_API_V1 = "modulo.plugin-v1";
  public static final String SCHEMA_ID = "https://krasforge.local/schemas/modulo.plugin-v1.json";

  public record SignatureAttestation(
      @JsonProperty("cosign_bundle_digest") String cosignBundleDigest,
      @JsonProperty("signing_identity") String signingIdentity,
      @JsonProperty("oidc_issuer") String oidcIssuer,
      @JsonProperty("kyverno_policy_verified") Boolean kyvernoPolicyVerified) {}

  public record SandboxSpec(
      @JsonProperty("runtime_class") String runtimeClass,
      @JsonProperty("image_reference") String imageReference,
      @JsonProperty("image_digest") String imageDigest,
      @JsonProperty("signature_attestation") SignatureAttestation signatureAttestation,
      @JsonProperty("host_mounts") List<String> hostMounts,
      @JsonProperty("egress_allowlist") List<String> egressAllowlist) {
    public SandboxSpec {
      hostMounts = hostMounts == null ? List.of() : List.copyOf(hostMounts);
      egressAllowlist = egressAllowlist == null ? List.of() : List.copyOf(egressAllowlist);
    }
  }

  public PluginTaxonomyManifest {
    engineBridges = engineBridges == null ? List.of() : List.copyOf(engineBridges);
    capabilities = capabilities == null ? List.of() : List.copyOf(capabilities);
  }

  public boolean isOffHoursVisible() {
    return Boolean.TRUE.equals(offHoursVisible);
  }

  public boolean isOwnerIsolationVerified() {
    return Boolean.TRUE.equals(ownerIsolationVerified);
  }

  public boolean isSandboxedKata() {
    return "sandboxed_kata".equals(runtime);
  }

  public boolean isBridge() {
    return "bridge".equals(archetype);
  }

  public boolean hasCapability(String capability) {
    return capabilities.contains(capability);
  }
}
