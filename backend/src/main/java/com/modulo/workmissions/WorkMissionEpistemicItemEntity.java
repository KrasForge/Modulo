package com.modulo.workmissions;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "work_mission_epistemic_items", schema = "public")
public class WorkMissionEpistemicItemEntity {

  @Id
  @Column(name = "item_id", nullable = false, columnDefinition = "text")
  private String itemId;

  @Column(name = "owner_id", nullable = false)
  private Long ownerId;

  @Column(name = "mission_id", nullable = false, columnDefinition = "text")
  private String missionId;

  @Column(name = "custody_tier", nullable = false, columnDefinition = "text")
  private String custodyTier;

  @Column(name = "kind", nullable = false, columnDefinition = "text")
  private String kind;

  @Column(name = "title", nullable = false, columnDefinition = "text")
  private String title;

  @Column(name = "status", nullable = false, columnDefinition = "text")
  private String status;

  @Column(name = "confidence_pct")
  private Short confidencePct;

  @Column(name = "brier_review_date")
  private LocalDate brierReviewDate;

  @Column(name = "due_at")
  private Instant dueAt;

  @Column(name = "counterparty", columnDefinition = "text")
  private String counterparty;

  @Column(name = "artifact_anchor_ref", columnDefinition = "text")
  private String artifactAnchorRef;

  @Column(name = "payload", nullable = false, columnDefinition = "text")
  private String payload = "{}";

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  public String getItemId() { return itemId; }
  public void setItemId(String itemId) { this.itemId = itemId; }

  public Long getOwnerId() { return ownerId; }
  public void setOwnerId(Long ownerId) { this.ownerId = ownerId; }

  public String getMissionId() { return missionId; }
  public void setMissionId(String missionId) { this.missionId = missionId; }

  public String getCustodyTier() { return custodyTier; }
  public void setCustodyTier(String custodyTier) { this.custodyTier = custodyTier; }

  public String getKind() { return kind; }
  public void setKind(String kind) { this.kind = kind; }

  public String getTitle() { return title; }
  public void setTitle(String title) { this.title = title; }

  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }

  public Short getConfidencePct() { return confidencePct; }
  public void setConfidencePct(Short confidencePct) { this.confidencePct = confidencePct; }

  public LocalDate getBrierReviewDate() { return brierReviewDate; }
  public void setBrierReviewDate(LocalDate brierReviewDate) { this.brierReviewDate = brierReviewDate; }

  public Instant getDueAt() { return dueAt; }
  public void setDueAt(Instant dueAt) { this.dueAt = dueAt; }

  public String getCounterparty() { return counterparty; }
  public void setCounterparty(String counterparty) { this.counterparty = counterparty; }

  public String getArtifactAnchorRef() { return artifactAnchorRef; }
  public void setArtifactAnchorRef(String artifactAnchorRef) { this.artifactAnchorRef = artifactAnchorRef; }

  public String getPayload() { return payload; }
  public void setPayload(String payload) { this.payload = payload; }

  public Instant getUpdatedAt() { return updatedAt; }
  public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
