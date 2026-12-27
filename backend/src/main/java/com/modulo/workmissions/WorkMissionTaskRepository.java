package com.modulo.workmissions;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface WorkMissionTaskRepository extends JpaRepository<WorkMissionTaskEntity, String> {
  List<WorkMissionTaskEntity> findByOwnerIdAndCustodyTierOrderByStartHhmmAsc(
      Long ownerId, String custodyTier);

  List<WorkMissionTaskEntity> findByOwnerIdAndCustodyTierNotAndCompletedFalseAndDeferredNextCycleFalse(
      Long ownerId, String custodyTier);

  Optional<WorkMissionTaskEntity> findByOwnerIdAndTaskId(Long ownerId, String taskId);
}
