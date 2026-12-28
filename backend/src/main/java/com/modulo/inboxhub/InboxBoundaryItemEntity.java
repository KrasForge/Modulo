package com.modulo.inboxhub;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "inbox_boundary_items", schema = "public")
public class InboxBoundaryItemEntity {

  @Id
  @Column(name = "item_id", nullable = false, columnDefinition = "text")
  private String itemId;

  @Column(name = "owner_id", nullable = false)
  private Long ownerId;

  @Column(name = "custody_tier", nullable = false, columnDefinition = "text")
  private String custodyTier;

  @Column(name = "tlp", nullable = false, columnDefinition = "text")
  private String tlp;

  @Column(name = "stream_kind", nullable = false, columnDefinition = "text")
  private String streamKind;

  @Column(name = "source_plugin_id", nullable = false, columnDefinition = "text")
  private String sourcePluginId;

  @Column(name = "status", nullable = false, columnDefinition = "text")
  private String status;

  @Column(name = "title", nullable = false, columnDefinition = "text")
  private String title;

  @Column(name = "summary_preview", nullable = false, columnDefinition = "text")
  private String summaryPreview = "";

  @Column(name = "artifact_sha256", columnDefinition = "text")
  private String artifactSha256;

  @Column(name = "praxis_blocker_count", nullable = false)
  private Integer praxisBlockerCount = 0;

  @Column(name = "clingo_priority_rank", nullable = false)
  private Integer clingoPriorityRank = 1000;

  @Column(name = "contact_id", columnDefinition = "text")
  private String contactId;

  @Column(name = "mission_id", columnDefinition = "text")
  private String missionId;

  @Column(name = "opsec_preflight", nullable = false, columnDefinition = "text")
  private String opsecPreflight = "{}";

  @Column(name = "extracted_entities", nullable = false, columnDefinition = "text")
  private String extractedEntities = "{}";

  @Column(name = "gate_payload", nullable = false, columnDefinition = "text")
  private String gatePayload = "{}";

  @Column(name = "sla_due_at")
  private Instant slaDueAt;

  @Column(name = "snoozed_until")
  private Instant snoozedUntil;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  public String getItemId() { return itemId; }
  public void setItemId(String itemId) { this.itemId = itemId; }

  public Long getOwnerId() { return ownerId; }
  public void setOwnerId(Long ownerId) { this.ownerId = ownerId; }

  public String getCustodyTier() { return custodyTier; }
  public void setCustodyTier(String custodyTier) { this.custodyTier = custodyTier; }

  public String getTlp() { return tlp; }
  public void setTlp(String tlp) { this.tlp = tlp; }

  public String getStreamKind() { return streamKind; }
  public void setStreamKind(String streamKind) { this.streamKind = streamKind; }

  public String getSourcePluginId() { return sourcePluginId; }
  public void setSourcePluginId(String sourcePluginId) { this.sourcePluginId = sourcePluginId; }

  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }

  public String getTitle() { return title; }
  public void setTitle(String title) { this.title = title; }

  public String getSummaryPreview() { return summaryPreview; }
  public void setSummaryPreview(String summaryPreview) { this.summaryPreview = summaryPreview; }

  public String getArtifactSha256() { return artifactSha256; }
  public void setArtifactSha256(String artifactSha256) { this.artifactSha256 = artifactSha256; }

  public Integer getPraxisBlockerCount() { return praxisBlockerCount; }
  public void setPraxisBlockerCount(Integer praxisBlockerCount) { this.praxisBlockerCount = praxisBlockerCount; }

  public Integer getClingoPriorityRank() { return clingoPriorityRank; }
  public void setClingoPriorityRank(Integer clingoPriorityRank) { this.clingoPriorityRank = clingoPriorityRank; }

  public String getContactId() { return contactId; }
  public void setContactId(String contactId) { this.contactId = contactId; }

  public String getMissionId() { return missionId; }
  public void setMissionId(String missionId) { this.missionId = missionId; }

  public String getOpsecPreflight() { return opsecPreflight; }
  public void setOpsecPreflight(String opsecPreflight) { this.opsecPreflight = opsecPreflight; }

  public String getExtractedEntities() { return extractedEntities; }
  public void setExtractedEntities(String extractedEntities) { this.extractedEntities = extractedEntities; }

  public String getGatePayload() { return gatePayload; }
  public void setGatePayload(String gatePayload) { this.gatePayload = gatePayload; }

  public Instant getSlaDueAt() { return slaDueAt; }
  public void setSlaDueAt(Instant slaDueAt) { this.slaDueAt = slaDueAt; }

  public Instant getSnoozedUntil() { return snoozedUntil; }
  public void setSnoozedUntil(Instant snoozedUntil) { this.snoozedUntil = snoozedUntil; }

  public Instant getCreatedAt() { return createdAt; }
  public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

  public Instant getUpdatedAt() { return updatedAt; }
  public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
