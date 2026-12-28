package com.modulo.inboxhub;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "inbox_decision_ledger", schema = "public")
public class InboxDecisionLedgerEntity {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  @Column(name = "seq_no")
  private Long seqNo;

  @Column(name = "receipt_id", nullable = false, unique = true, columnDefinition = "text")
  private String receiptId;

  @Column(name = "owner_id", nullable = false)
  private Long ownerId;

  @Column(name = "custody_tier", nullable = false, columnDefinition = "text")
  private String custodyTier;

  @Column(name = "gate_plugin_id", nullable = false, columnDefinition = "text")
  private String gatePluginId;

  @Column(name = "boundary_item_id", columnDefinition = "text")
  private String boundaryItemId;

  @Column(name = "verdict", nullable = false, columnDefinition = "text")
  private String verdict;

  @Column(name = "artifact_sha256", nullable = false, columnDefinition = "text")
  private String artifactSha256;

  @Column(name = "canonical_payload", nullable = false, columnDefinition = "text")
  private String canonicalPayload = "{}";

  @Column(name = "signer_key_id", nullable = false, columnDefinition = "text")
  private String signerKeyId;

  @Column(name = "ed25519_signature", nullable = false, columnDefinition = "text")
  private String ed25519Signature;

  @Column(name = "prev_merkle_root", nullable = false, columnDefinition = "text")
  private String prevMerkleRoot;

  @Column(name = "entry_merkle_root", nullable = false, columnDefinition = "text")
  private String entryMerkleRoot;

  @Column(name = "signed_at", nullable = false)
  private Instant signedAt = Instant.now();

  public Long getSeqNo() { return seqNo; }
  public void setSeqNo(Long seqNo) { this.seqNo = seqNo; }

  public String getReceiptId() { return receiptId; }
  public void setReceiptId(String receiptId) { this.receiptId = receiptId; }

  public Long getOwnerId() { return ownerId; }
  public void setOwnerId(Long ownerId) { this.ownerId = ownerId; }

  public String getCustodyTier() { return custodyTier; }
  public void setCustodyTier(String custodyTier) { this.custodyTier = custodyTier; }

  public String getGatePluginId() { return gatePluginId; }
  public void setGatePluginId(String gatePluginId) { this.gatePluginId = gatePluginId; }

  public String getBoundaryItemId() { return boundaryItemId; }
  public void setBoundaryItemId(String boundaryItemId) { this.boundaryItemId = boundaryItemId; }

  public String getVerdict() { return verdict; }
  public void setVerdict(String verdict) { this.verdict = verdict; }

  public String getArtifactSha256() { return artifactSha256; }
  public void setArtifactSha256(String artifactSha256) { this.artifactSha256 = artifactSha256; }

  public String getCanonicalPayload() { return canonicalPayload; }
  public void setCanonicalPayload(String canonicalPayload) { this.canonicalPayload = canonicalPayload; }

  public String getSignerKeyId() { return signerKeyId; }
  public void setSignerKeyId(String signerKeyId) { this.signerKeyId = signerKeyId; }

  public String getEd25519Signature() { return ed25519Signature; }
  public void setEd25519Signature(String ed25519Signature) { this.ed25519Signature = ed25519Signature; }

  public String getPrevMerkleRoot() { return prevMerkleRoot; }
  public void setPrevMerkleRoot(String prevMerkleRoot) { this.prevMerkleRoot = prevMerkleRoot; }

  public String getEntryMerkleRoot() { return entryMerkleRoot; }
  public void setEntryMerkleRoot(String entryMerkleRoot) { this.entryMerkleRoot = entryMerkleRoot; }

  public Instant getSignedAt() { return signedAt; }
  public void setSignedAt(Instant signedAt) { this.signedAt = signedAt; }
}
