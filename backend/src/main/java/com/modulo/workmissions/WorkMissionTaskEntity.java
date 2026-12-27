package com.modulo.workmissions;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "work_mission_tasks", schema = "public")
public class WorkMissionTaskEntity {

  @Id
  @Column(name = "task_id", nullable = false, columnDefinition = "text")
  private String taskId;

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

  @Column(name = "start_hhmm", nullable = false, columnDefinition = "text")
  private String startHhmm = "09:00";

  @Column(name = "duration_min", nullable = false)
  private Integer durationMin = 45;

  @Column(name = "scheduled_start_utc")
  private Instant scheduledStartUtc;

  @Column(name = "scheduled_end_utc")
  private Instant scheduledEndUtc;

  @Column(name = "priority", nullable = false)
  private Short priority = 2;

  @Column(name = "energy", nullable = false, columnDefinition = "text")
  private String energy = "Medium";

  @Column(name = "completed", nullable = false)
  private Boolean completed = false;

  @Column(name = "is_hard_commitment", nullable = false)
  private Boolean isHardCommitment = true;

  @Column(name = "deferred_next_cycle", nullable = false)
  private Boolean deferredNextCycle = false;

  @Column(name = "para_task_id", columnDefinition = "text")
  private String paraTaskId;

  @Column(name = "logged_minutes", nullable = false)
  private Integer loggedMinutes = 0;

  @Column(name = "payload", nullable = false, columnDefinition = "text")
  private String payload = "{}";

  @Column(name = "revision", nullable = false)
  private Long revision = 1L;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  public String getTaskId() { return taskId; }
  public void setTaskId(String taskId) { this.taskId = taskId; }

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

  public String getStartHhmm() { return startHhmm; }
  public void setStartHhmm(String startHhmm) { this.startHhmm = startHhmm; }

  public Integer getDurationMin() { return durationMin; }
  public void setDurationMin(Integer durationMin) { this.durationMin = durationMin; }

  public Instant getScheduledStartUtc() { return scheduledStartUtc; }
  public void setScheduledStartUtc(Instant scheduledStartUtc) { this.scheduledStartUtc = scheduledStartUtc; }

  public Instant getScheduledEndUtc() { return scheduledEndUtc; }
  public void setScheduledEndUtc(Instant scheduledEndUtc) { this.scheduledEndUtc = scheduledEndUtc; }

  public Short getPriority() { return priority; }
  public void setPriority(Short priority) { this.priority = priority; }

  public String getEnergy() { return energy; }
  public void setEnergy(String energy) { this.energy = energy; }

  public Boolean getCompleted() { return completed; }
  public void setCompleted(Boolean completed) { this.completed = completed; }

  public Boolean getIsHardCommitment() { return isHardCommitment; }
  public void setIsHardCommitment(Boolean isHardCommitment) { this.isHardCommitment = isHardCommitment; }

  public Boolean getDeferredNextCycle() { return deferredNextCycle; }
  public void setDeferredNextCycle(Boolean deferredNextCycle) { this.deferredNextCycle = deferredNextCycle; }

  public String getParaTaskId() { return paraTaskId; }
  public void setParaTaskId(String paraTaskId) { this.paraTaskId = paraTaskId; }

  public Integer getLoggedMinutes() { return loggedMinutes; }
  public void setLoggedMinutes(Integer loggedMinutes) { this.loggedMinutes = loggedMinutes; }

  public String getPayload() { return payload; }
  public void setPayload(String payload) { this.payload = payload; }

  public Long getRevision() { return revision; }
  public void setRevision(Long revision) { this.revision = revision; }

  public Instant getUpdatedAt() { return updatedAt; }
  public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
