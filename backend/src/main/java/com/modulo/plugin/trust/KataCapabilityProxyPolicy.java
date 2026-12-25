package com.modulo.plugin.trust;

import com.modulo.plugin.api.PluginException;
import com.modulo.plugin.manifest.PluginTaxonomyManifest;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * ADR-0013 (MODULO-223) runtime capability proxy policy for {@code sandboxed_kata} plugins.
 *
 * <p>Mediates capability invocations, allowlisted {@code oikos_egress_fetch} HTTP calls, and
 * environment sanitization so third-party / untrusted plugins running inside Oikos Kata micro-VMs
 * never gain raw egress, {@code mtls.engine_rpc}, host mounts, or direct PostgreSQL credentials.
 */
@Component
public class KataCapabilityProxyPolicy {

  private static final Pattern IPV4 =
      Pattern.compile("^(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$");
  private static final Pattern FQDN =
      Pattern.compile("^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$");
  private static final Pattern PRIVATE_OR_LOCAL_HOST =
      Pattern.compile(
          "(?i)^(?:localhost|.*\\.(?:local|lan|home|internal|localhost|ts\\.net|home\\.arpa))$");
  private static final Pattern FORBIDDEN_DB_KEY =
      Pattern.compile(
          "(?i)^(?:database_url|jdbc_url|pg(?:host|port|user|password|database|passfile|sslmode)|spring_datasource.*|db_(?:url|host|user|username|password))$");
  private static final Pattern FORBIDDEN_DB_VALUE =
      Pattern.compile("(?i)(?:jdbc:|postgres(?:ql)?://)");
  private static final Set<String> FORBIDDEN_MOUNT_KEYS =
      Set.of("host_mounts", "hostmounts", "bind_mounts", "volumes", "hostpath");

  /**
   * Validates that a {@code sandboxed_kata} plugin is explicitly granted {@code capability} and
   * that the capability is permitted by its archetype matrix (never {@code mtls.engine_rpc}).
   */
  public void assertCapabilityAllowed(PluginTaxonomyManifest manifest, String capability)
      throws PluginException {
    if (manifest == null) {
      throw new PluginException("Kata capability proxy denied: missing manifest.");
    }
    if (capability == null || capability.isBlank()) {
      throw new PluginException("Kata capability proxy denied: blank capability.");
    }
    if ("mtls.engine_rpc".equals(capability)) {
      throw new PluginException(
          "Kata capability proxy denied: sandboxed_kata plugin \""
              + manifest.id()
              + "\" may never invoke mtls.engine_rpc.");
    }
    if (!PluginTaxonomyValidator.isCapabilityAllowed(manifest.archetype(), capability)) {
      throw new PluginException(
          "Kata capability proxy denied: capability \""
              + capability
              + "\" is forbidden for archetype \""
              + manifest.archetype()
              + "\".");
    }
    if (!manifest.hasCapability(capability)) {
      throw new PluginException(
          "Kata capability proxy denied: plugin \""
              + manifest.id()
              + "\" did not declare capability \""
              + capability
              + "\".");
    }
  }

  /**
   * Validates that a domain entry in {@code sandbox.egress_allowlist} is a strict public FQDN
   * (no wildcards, no raw IPv4/IPv6, no localhost/private suffixes, no schemes/paths).
   */
  public static boolean isValidEgressDomain(String domain) {
    if (domain == null || domain.isBlank()) return false;
    String normalized = domain.trim().toLowerCase(Locale.ROOT);
    if (normalized.contains("*")
        || normalized.contains(":")
        || normalized.contains("/")
        || normalized.contains("@")
        || IPV4.matcher(normalized).matches()
        || PRIVATE_OR_LOCAL_HOST.matcher(normalized).matches()) {
      return false;
    }
    return FQDN.matcher(normalized).matches();
  }

  /**
   * Fail-closed outbound egress check for {@code oikos_egress_fetch}. Only HTTPS URLs targeting a
   * domain explicitly present in {@code manifest.sandbox().egressAllowlist()} are allowed.
   */
  public void assertEgressAllowed(PluginTaxonomyManifest manifest, String targetUrl)
      throws PluginException {
    assertCapabilityAllowed(manifest, "oikos_egress_fetch");
    if (manifest.sandbox() == null) {
      throw new PluginException("Kata egress proxy denied: missing sandbox block.");
    }
    if (targetUrl == null || targetUrl.isBlank()) {
      throw new PluginException("Kata egress proxy denied: blank target URL.");
    }

    URI uri;
    try {
      uri = new URI(targetUrl.trim());
    } catch (URISyntaxException invalid) {
      throw new PluginException("Kata egress proxy denied: malformed URL.", invalid);
    }

    if (!"https".equalsIgnoreCase(uri.getScheme())) {
      throw new PluginException(
          "Kata egress proxy denied: only https:// egress is allowed (got scheme \""
              + uri.getScheme()
              + "\").");
    }
    if (uri.getRawUserInfo() != null) {
      throw new PluginException("Kata egress proxy denied: credentials in egress URL are forbidden.");
    }

    String host = uri.getHost();
    if (host == null || !isValidEgressDomain(host)) {
      throw new PluginException(
          "Kata egress proxy denied: target host \""
              + host
              + "\" is not a valid public FQDN (raw IPs, wildcards, and private hosts are forbidden).");
    }

    String normalizedHost = host.toLowerCase(Locale.ROOT);
    Set<String> allowlist = new HashSet<>();
    for (String entry : manifest.sandbox().egressAllowlist()) {
      if (isValidEgressDomain(entry)) {
        allowlist.add(entry.trim().toLowerCase(Locale.ROOT));
      }
    }
    if (!allowlist.contains(normalizedHost)) {
      throw new PluginException(
          "Kata egress proxy denied: host \""
              + normalizedHost
              + "\" is not in sandbox.egress_allowlist for plugin \""
              + manifest.id()
              + "\".");
    }
  }

  /**
   * Rejects any runtime launch configuration attempting to inject direct PostgreSQL credentials or
   * host volume mounts into a {@code sandboxed_kata} micro-VM.
   */
  public void assertRuntimeConfigSanitized(Map<String, ?> runtimeConfig) throws PluginException {
    if (runtimeConfig == null || runtimeConfig.isEmpty()) {
      return;
    }
    for (Map.Entry<String, ?> entry : runtimeConfig.entrySet()) {
      String key = entry.getKey() == null ? "" : entry.getKey().trim();
      String lowerKey = key.toLowerCase(Locale.ROOT);
      if (FORBIDDEN_DB_KEY.matcher(key).matches()) {
        throw new PluginException(
            "Kata isolation violation: direct PostgreSQL credential key \""
                + key
                + "\" is forbidden in sandboxed_kata config.");
      }
      if (FORBIDDEN_MOUNT_KEYS.contains(lowerKey)) {
        Object val = entry.getValue();
        boolean nonEmpty =
            val != null
                && !(val instanceof Collection<?> col && col.isEmpty())
                && !(val instanceof String s && s.isBlank());
        if (nonEmpty) {
          throw new PluginException(
              "Kata isolation violation: host mount configuration key \""
                  + key
                  + "\" is forbidden in sandboxed_kata config.");
        }
      }
      String valueStr = entry.getValue() == null ? "" : String.valueOf(entry.getValue());
      if (FORBIDDEN_DB_VALUE.matcher(valueStr).find()) {
        throw new PluginException(
            "Kata isolation violation: direct PostgreSQL connection string detected in config key \""
                + key
                + "\".");
      }
    }
  }
}
