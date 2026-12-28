package com.modulo.inboxhub;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface InboxBoundaryItemRepository extends JpaRepository<InboxBoundaryItemEntity, String> {

  List<InboxBoundaryItemEntity> findByOwnerIdAndCustodyTier(Long ownerId, String custodyTier);

  List<InboxBoundaryItemEntity> findByOwnerIdAndCustodyTierNot(Long ownerId, String custodyTier);

  Optional<InboxBoundaryItemEntity> findByOwnerIdAndItemId(Long ownerId, String itemId);
}
