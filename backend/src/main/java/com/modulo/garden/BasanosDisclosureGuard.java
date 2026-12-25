package com.modulo.garden;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0015 (`BASANOS-250`) fail-closed TLP-capped disclosure guard for Basanos finding and
 * report exports.
 *
 * <p>Enforces the monotonic TLP lattice ({@code CLEAR < GREEN < AMBER < AMBER+STRICT < RED}) via
 * {@link PluginCustodyPolicy}:
 * <ul>
 *   <li>{@code TLP:RED} findings are unconditionally blocked from all outbound feed exports
 *       (including {@code TLP:GREEN} and {@code TLP:CLEAR} feeds).</li>
 *   <li>Any finding whose TLP exceeds the target feed ceiling, carries an unparseable/missing TLP,
 *       belongs to {@code engagement_airgap} / {@code owner_private} custody, or comes from a
 *       {@code personal_private} plugin is blocked fail-closed.</li>
 *   <li>Any attempt to downgrade a finding's TLP (e.g., {@code TLP:RED -> TLP:GREEN}) is rejected
 *       with {@code TlpDowngradeForbidden}.</li>
 * </ul>
 */
@Component
public class BasanosDisclosureGuard {

  public record BasanosFinding(
      @JsonAlias("finding_id") String findingId,
      String title,
      String severity,
      String tlp,
      @JsonAlias("custody_class") String custodyClass,
      @JsonAlias("max_exposure") String maxExposure,
      @JsonAlias("artifact_sha256") String artifactSha256,
      JsonNode details) {}

  public record DisclosureExportRequest(
      String engagement,
      @JsonAlias({"feed_tlp_ceiling", "tlp_ceiling", "tlpCeiling"}) String feedTlpCeiling,
      String format,
      @JsonAlias("strict_fail_closed") Boolean strictFailClosed,
      List<BasanosFinding> findings) {}

  /** Metadata-only audit entry for a blocked finding (zero finding body/details leaked). */
  public record BlockedFinding(String findingId, String tlp, String reason) {}

  public record DisclosureExportResult(
      String engagement,
      String feedTlpCeiling,
      String format,
      List<BasanosFinding> exported,
      List<BlockedFinding> blocked) {}

  public static class TlpDisclosureException extends ResponseStatusException {
    private final List<BlockedFinding> blocked;

    public TlpDisclosureException(HttpStatus status, String code, List<BlockedFinding> blocked) {
      super(status, code);
      this.blocked = blocked == null ? List.of() : List.copyOf(blocked);
    }

    public List<BlockedFinding> blocked() {
      return blocked;
    }
  }

  /**
   * Fail-closed predicate verifying whether a single Basanos finding may leave Modulo on a feed
   * capped at {@code feedTlpCeiling}. Unconditionally returns {@code false} for {@code TLP:RED},
   * missing/unknown TLP markings, {@code engagement_airgap}/{@code owner_private} custody, and
   * {@code personal_private} exposure.
   */
  public static boolean isFindingAllowedForFeed(BasanosFinding finding, String feedTlpCeiling) {
    if (finding == null || finding.tlp() == null || finding.tlp().isBlank()) {
      return false;
    }
    if (feedTlpCeiling == null || feedTlpCeiling.isBlank()) {
      return false;
    }
    try {
      String ceiling = PluginCustodyPolicy.normalizeTlp(feedTlpCeiling);
      if ("red".equals(ceiling)) {
        return false;
      }
      return PluginCustodyPolicy.isOutboundCtiExportAllowed(
          finding.maxExposure(), finding.custodyClass(), finding.tlp(), ceiling);
    } catch (IllegalArgumentException invalid) {
      return false;
    }
  }

  /**
   * Enforces monotonic TLP progression on Basanos disclosure relabeling; any downgrade (such as
   * {@code TLP:RED -> TLP:GREEN} or {@code TLP:CLEAR}) fails closed with HTTP {@code 403}.
   */
  public static String assertNoTlpDowngrade(String currentTlp, String targetTlp) {
    try {
      return PluginCustodyPolicy.assertMonotonicTlp(currentTlp, targetTlp);
    } catch (IllegalArgumentException violation) {
      throw new TlpDisclosureException(HttpStatus.FORBIDDEN, "TlpDowngradeForbidden", List.of());
    }
  }

  /**
   * Partitions findings for an outbound feed capped at {@code request.feedTlpCeiling()}. Blocked
   * findings are excluded from {@code exported} and summarized by ID, normalized TLP, and reason
   * only.
   */
  public DisclosureExportResult filterForFeedExport(DisclosureExportRequest request) {
    if (request == null) {
      throw new TlpDisclosureException(HttpStatus.BAD_REQUEST, "InvalidDisclosureRequest", List.of());
    }
    String ceiling = normalizeOutboundFeedCeiling(request.feedTlpCeiling());
    String engagement = request.engagement() == null ? "" : request.engagement().strip();
    String format =
        (request.format() == null || request.format().isBlank())
            ? "stix-2.1"
            : request.format().strip().toLowerCase(Locale.ROOT);
    List<BasanosFinding> findings = request.findings() == null ? List.of() : request.findings();

    var exported = new ArrayList<BasanosFinding>();
    var blocked = new ArrayList<BlockedFinding>();
    for (int i = 0; i < findings.size(); i++) {
      BasanosFinding finding = findings.get(i);
      String id =
          (finding == null || finding.findingId() == null || finding.findingId().isBlank())
              ? "finding-" + (i + 1)
              : finding.findingId().strip();
      String denialReason = denialReason(finding, ceiling);
      if (denialReason != null) {
        String reportedTlp = safeTlpLabel(finding == null ? null : finding.tlp());
        blocked.add(new BlockedFinding(id, reportedTlp, denialReason));
      } else {
        exported.add(finding);
      }
    }
    return new DisclosureExportResult(
        engagement, "TLP:" + ceiling.toUpperCase(Locale.ROOT), format, List.copyOf(exported), List.copyOf(blocked));
  }

  /**
   * Strict fail-closed sabotage gate: rejects the entire feed export with HTTP {@code 403
   * TlpCeilingViolation} if any finding violates the feed TLP ceiling (e.g., a {@code TLP:RED}
   * finding targeting a {@code TLP:GREEN} or {@code TLP:CLEAR} feed).
   */
  public DisclosureExportResult enforceFeedExport(DisclosureExportRequest request) {
    DisclosureExportResult result = filterForFeedExport(request);
    if (!result.blocked().isEmpty()) {
      throw new TlpDisclosureException(HttpStatus.FORBIDDEN, "TlpCeilingViolation", result.blocked());
    }
    return result;
  }

  /**
   * Executes a Basanos disclosure export. Defaults to strict fail-closed ({@code strictFailClosed}
   * absent or {@code true}); when explicitly {@code false}, filters disallowed findings out while
   * returning metadata-only block receipts.
   */
  public DisclosureExportResult export(DisclosureExportRequest request) {
    if (request != null && Boolean.FALSE.equals(request.strictFailClosed())) {
      return filterForFeedExport(request);
    }
    return enforceFeedExport(request);
  }

  private static String normalizeOutboundFeedCeiling(String rawCeiling) {
    if (rawCeiling == null || rawCeiling.isBlank()) {
      throw new TlpDisclosureException(HttpStatus.BAD_REQUEST, "InvalidTlpCeiling", List.of());
    }
    String normalized;
    try {
      normalized = PluginCustodyPolicy.normalizeTlp(rawCeiling);
    } catch (IllegalArgumentException invalid) {
      throw new TlpDisclosureException(HttpStatus.BAD_REQUEST, "InvalidTlpCeiling", List.of());
    }
    if ("red".equals(normalized)) {
      throw new TlpDisclosureException(HttpStatus.FORBIDDEN, "TlpRedFeedForbidden", List.of());
    }
    return normalized;
  }

  private static String denialReason(BasanosFinding finding, String normalizedCeiling) {
    if (finding == null) {
      return "missing_finding";
    }
    if (finding.maxExposure() != null
        && "personal_private".equalsIgnoreCase(finding.maxExposure().strip())) {
      return "personal_private_exposure_blocked";
    }
    if (finding.custodyClass() != null
        && PluginCustodyPolicy.BLOCKED_CUSTODY_CLASSES.contains(
            finding.custodyClass().strip().toLowerCase(Locale.ROOT))) {
      return "restricted_custody_class_blocked";
    }
    if (finding.tlp() == null || finding.tlp().isBlank()) {
      return "missing_tlp_marking";
    }
    String normalizedTlp;
    try {
      normalizedTlp = PluginCustodyPolicy.normalizeTlp(finding.tlp());
    } catch (IllegalArgumentException invalid) {
      return "invalid_tlp_marking";
    }
    if ("red".equals(normalizedTlp)) {
      return "tlp_red_strictly_blocked_from_feed_export";
    }
    if (PluginCustodyPolicy.tlpRank(normalizedTlp)
        > PluginCustodyPolicy.tlpRank(normalizedCeiling)) {
      return "tlp_" + normalizedTlp + "_exceeds_feed_ceiling_" + normalizedCeiling;
    }
    if (!PluginCustodyPolicy.isOutboundCtiExportAllowed(
        finding.maxExposure(), finding.custodyClass(), normalizedTlp, normalizedCeiling)) {
      return "custody_policy_denied";
    }
    return null;
  }

  private static String safeTlpLabel(String raw) {
    if (raw == null || raw.isBlank()) {
      return "UNMARKED";
    }
    try {
      return "TLP:" + PluginCustodyPolicy.normalizeTlp(raw).toUpperCase(Locale.ROOT);
    } catch (IllegalArgumentException invalid) {
      return "INVALID";
    }
  }
}
