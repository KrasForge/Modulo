package com.modulo.workmissions;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface WorkMissionRepository extends JpaRepository<WorkMissionEntity, Long> {
  List<WorkMissionEntity> findByOwnerIdAndCustodyTierOrderByWipSlotAscUpdatedAtDesc(
      Long ownerId, String custodyTier);

  List<WorkMissionEntity> findByOwnerIdAndStatusAndWipSlotIsNotNull(Long ownerId, String status);

  List<WorkMissionEntity> findByOwnerIdAndCustodyTierNotAndStatusAndWipSlotIsNotNull(
      Long ownerId, String custodyTier, String status);

  Optional<WorkMissionEntity> findByOwnerIdAndMissionId(Long ownerId, String missionId);
}
