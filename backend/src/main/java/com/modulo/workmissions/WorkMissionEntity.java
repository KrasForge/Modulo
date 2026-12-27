package com.modulo.workmissions;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(
    name = "work_missions",
    schema = "public",
    uniqueConstraints = {
      @UniqueConstraint(name = "uq_work_missions_owner_mission", columnNames = {"owner_id", "mission_id"})
    })
public class WorkMissionEntity {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "owner_id", nullable = false)
  private Long ownerId;

  @Column(name = "mission_id", nullable = false, columnDefinition = "text")
  private String missionId;

  @Column(name = "custody_tier", nullable = false, columnDefinition = "text")
  private String custodyTier;

  @Column(name = "tlp", nullable = false, columnDefinition = "text")
  private String tlp;

  @Column(name = "title", nullable = false, columnDefinition = "text")
  private String title;

  @Column(name = "status", nullable = false, columnDefinition = "text")
  private String status;

  @Column(name = "wip_slot")
  private Short wipSlot;

  @Column(name = "blueprint_id", nullable = false, columnDefinition = "text")
  private String blueprintId = "custom";

  @Column(name = "okr_parent_link", columnDefinition = "text")
  private String okrParentLink;

  @Column(name = "weekly_hours_target", nullable = false, precision = 5, scale = 2)
  private BigDecimal weeklyHoursTarget = BigDecimal.valueOf(12.0);

  @Column(name = "target_date")
  private LocalDate targetDate;

  @Column(name = "resource_bindings", nullable = false, columnDefinition = "text")
  private String resourceBindings = "{}";

  @Column(name = "pinned_tool_ids", nullable = false, columnDefinition = "text")
  private String pinnedToolIds = "[]";

  @Column(name = "chora_forecast", nullable = false, columnDefinition = "text")
  private String choraForecast = "{}";

  @Column(name = "charter_markdown", nullable = false, columnDefinition = "text")
  private String charterMarkdown = "";

  @Column(name = "vault_note_path", nullable = false, columnDefinition = "text")
  private String vaultNotePath = "";

  @Column(name = "vault_content_sha256", nullable = false, columnDefinition = "text")
  private String vaultContentSha256 = "";

  @Column(name = "revision", nullable = false)
  private Long revision = 1L;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  public Long getId() { return id; }
  public void setId(Long id) { this.id = id; }

  public Long getOwnerId() { return ownerId; }
  public void setOwnerId(Long ownerId) { this.ownerId = ownerId; }

  public String getMissionId() { return missionId; }
  public void setMissionId(String missionId) { this.missionId = missionId; }

  public String getCustodyTier() { return custodyTier; }
  public void setCustodyTier(String custodyTier) { this.custodyTier = custodyTier; }

  public String getTlp() { return tlp; }
  public void setTlp(String tlp) { this.tlp = tlp; }

  public String getTitle() { return title; }
  public void setTitle(String title) { this.title = title; }

  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }

  public Short getWipSlot() { return wipSlot; }
  public void setWipSlot(Short wipSlot) { this.wipSlot = wipSlot; }

  public String getBlueprintId() { return blueprintId; }
  public void setBlueprintId(String blueprintId) { this.blueprintId = blueprintId; }

  public String getOkrParentLink() { return okrParentLink; }
  public void setOkrParentLink(String okrParentLink) { this.okrParentLink = okrParentLink; }

  public BigDecimal getWeeklyHoursTarget() { return weeklyHoursTarget; }
  public void setWeeklyHoursTarget(BigDecimal weeklyHoursTarget) { this.weeklyHoursTarget = weeklyHoursTarget; }

  public LocalDate getTargetDate() { return targetDate; }
  public void setTargetDate(LocalDate targetDate) { this.targetDate = targetDate; }

  public String getResourceBindings() { return resourceBindings; }
  public void setResourceBindings(String resourceBindings) { this.resourceBindings = resourceBindings; }

  public String getPinnedToolIds() { return pinnedToolIds; }
  public void setPinnedToolIds(String pinnedToolIds) { this.pinnedToolIds = pinnedToolIds; }

  public String getChoraForecast() { return choraForecast; }
  public void setChoraForecast(String choraForecast) { this.choraForecast = choraForecast; }

  public String getCharterMarkdown() { return charterMarkdown; }
  public void setCharterMarkdown(String charterMarkdown) { this.charterMarkdown = charterMarkdown; }

  public String getVaultNotePath() { return vaultNotePath; }
  public void setVaultNotePath(String vaultNotePath) { this.vaultNotePath = vaultNotePath; }

  public String getVaultContentSha256() { return vaultContentSha256; }
  public void setVaultContentSha256(String vaultContentSha256) { this.vaultContentSha256 = vaultContentSha256; }

  public Long getRevision() { return revision; }
  public void setRevision(Long revision) { this.revision = revision; }

  public Instant getUpdatedAt() { return updatedAt; }
  public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
