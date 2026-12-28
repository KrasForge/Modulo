package com.modulo.inboxhub;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface InboxDecisionLedgerRepository extends JpaRepository<InboxDecisionLedgerEntity, Long> {

  List<InboxDecisionLedgerEntity> findByOwnerIdAndCustodyTierOrderBySeqNoAsc(
      Long ownerId, String custodyTier);

  Optional<InboxDecisionLedgerEntity> findTopByOwnerIdAndCustodyTierOrderBySeqNoDesc(
      Long ownerId, String custodyTier);
}
