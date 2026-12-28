package com.modulo.inboxhub;

import com.fasterxml.jackson.annotation.JsonAlias;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Canonical DTOs for Modulo Inbox Hub &amp; Boundary Command Center ({@code /api/inbox-hub/*}).
 *
 * <p>CamelCase JSON field names match {@code frontend/src/features/workspace/inboxHub/inboxHubModel.ts}
 * exactly, while request DTOs also accept snake_case aliases for interoperability.
 */
public final class InboxHubDtos {

  private InboxHubDtos() {}

  public record OpsecPreflightDto(
      boolean tlpCeilingPass,
      String tlpCeilingDetail,
      boolean bloomClean,
      int bloomHitCount,
      boolean metadataScrubbed,
      List<String> metadataIssues,
      Boolean recipientVerified,
      String recipientDomain,
      String pgpFingerprint,
      Instant checkedAt) {}

  public record ExtractedEntitiesDto(
      List<String> wikilinks,
      List<String> isoDates,
      Integer durationMinutes,
      List<String> amounts,
      List<String> ibans,
      String suggestedMission,
      String captureKind,
      String audioDurationLabel) {}

  public record BoundaryItemDto(
      String itemId,
      String custodyTier,
      String tlp,
      String streamKind,
      String sourcePluginId,
      String status,
      String title,
      String summaryPreview,
      String artifactSha256,
      int praxisBlockerCount,
      int clingoPriorityRank,
      String contactId,
      String missionId,
      OpsecPreflightDto opsecPreflight,
      ExtractedEntitiesDto extractedEntities,
      Map<String, Object> gatePayload,
      Instant slaDueAt,
      Instant snoozedUntil,
      Instant createdAt,
      Instant updatedAt) {}

  /**
   * Zero-leak foreign-enclave urgency counter ({@code INBOX-INV-02} / {@code SAB-INBOX-02}).
   * Strictly omits foreign titles, summaries, IDs, and payloads.
   */
  public record OpaqueForeignInboxCountDto(
      String custodyTier,
      long pendingGatesCount,
      long urgentSlaCount) {}

  public record LedgerEntryDto(
      long seqNo,
      String receiptId,
      String custodyTier,
      String gatePluginId,
      String boundaryItemId,
      String verdict,
      String artifactSha256,
      Map<String, Object> canonicalPayload,
      String signerKeyId,
      String ed25519Signature,
      String prevMerkleRoot,
      String entryMerkleRoot,
      Instant signedAt) {}

  public record LedgerVerifyResponse(
      boolean valid,
      String status,
      int totalEntries,
      int verifiedCount,
      int todayReceiptsCount,
      String latestMerkleRoot,
      Long brokenSeqNo,
      String brokenReason,
      List<LedgerEntryDto> entries) {}

  public record BootstrapResponse(
      String activeEnclave,
      boolean quietMode,
      List<BoundaryItemDto> items,
      int quietBufferedCount,
      List<BoundaryItemDto> quietBufferedItems,
      List<BoundaryItemDto> expiringClocks,
      List<OpaqueForeignInboxCountDto> opaqueForeignCounts,
      int todaySignedReceiptsCount,
      String ledgerStatus,
      String latestMerkleRoot) {}

  public record CreateItemRequest(
      @JsonAlias("item_id") String itemId,
      @JsonAlias("custody_tier") String custodyTier,
      String tlp,
      @JsonAlias("stream_kind") String streamKind,
      @JsonAlias("source_plugin_id") String sourcePluginId,
      String status,
      String title,
      @JsonAlias("summary_preview") String summaryPreview,
      @JsonAlias("artifact_sha256") String artifactSha256,
      @JsonAlias("praxis_blocker_count") Integer praxisBlockerCount,
      @JsonAlias("clingo_priority_rank") Integer clingoPriorityRank,
      @JsonAlias("contact_id") String contactId,
      @JsonAlias("mission_id") String missionId,
      @JsonAlias("capture_kind") String captureKind,
      @JsonAlias("audio_duration_label") String audioDurationLabel,
      @JsonAlias("gate_payload") Map<String, Object> gatePayload,
      @JsonAlias("sla_due_at") Instant slaDueAt,
      @JsonAlias("snoozed_until") Instant snoozedUntil) {}

  public record UpdateItemRequest(
      String status,
      @JsonAlias("snoozed_until") Instant snoozedUntil,
      @JsonAlias("sla_due_at") Instant slaDueAt,
      String title,
      @JsonAlias("summary_preview") String summaryPreview,
      String tlp,
      @JsonAlias("scrub_metadata") Boolean scrubMetadata,
      @JsonAlias("bloom_tokens") List<String> bloomTokens,
      @JsonAlias("gate_payload") Map<String, Object> gatePayload) {}

  public record StageOutboundRequest(
      @JsonAlias("item_id") String itemId,
      @JsonAlias("custody_tier") String custodyTier,
      String tlp,
      String title,
      @JsonAlias("summary_preview") String summaryPreview,
      String body,
      String recipient,
      @JsonAlias("pgp_fingerprint") String pgpFingerprint,
      @JsonAlias("contact_id") String contactId,
      @JsonAlias("mission_id") String missionId,
      String channel,
      @JsonAlias("bloom_tokens") List<String> bloomTokens,
      @JsonAlias("sla_due_at") Instant slaDueAt,
      @JsonAlias("gate_payload") Map<String, Object> gatePayload) {}

  public record RouteCaptureRequest(
      String target,
      @JsonAlias("destination_ref") String destinationRef,
      String notes) {}

  public record RouteCaptureResponse(
      String itemId,
      String target,
      String targetEntityId,
      String targetLabel,
      String previousStatus,
      String status,
      boolean undoSupported,
      BoundaryItemDto item) {}

  public record GateDecideRequest(
      String verdict,
      @JsonAlias("expected_artifact_sha256") String expectedArtifactSha256,
      @JsonAlias("signer_key_id") String signerKeyId,
      @JsonAlias("ed25519_signature") String ed25519Signature,
      String rationale,
      @JsonAlias("canonical_payload") Map<String, Object> canonicalPayload) {}

  public record GateDecideResponse(
      String itemId,
      String itemStatus,
      LedgerEntryDto receipt,
      BoundaryItemDto item) {}
}
