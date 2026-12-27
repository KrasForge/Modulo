package com.modulo.workmissions;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface WorkMissionEpistemicItemRepository
    extends JpaRepository<WorkMissionEpistemicItemEntity, String> {
  List<WorkMissionEpistemicItemEntity> findByOwnerIdAndCustodyTierOrderByUpdatedAtDesc(
      Long ownerId, String custodyTier);
}
