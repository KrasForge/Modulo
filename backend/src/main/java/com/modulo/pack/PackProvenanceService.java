package com.modulo.pack;

import com.modulo.util.LogSanitizer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.Optional;

/**
 * Local cryptographic provenance and entitlement checks for packs.
 * Legacy EVM/web3j smart-contract anchoring was removed in MODULO-CLEANUP (#82);
 * pack provenance uses deterministic SHA-256 content-hash digests stored in PostgreSQL.
 */
@Service
public class PackProvenanceService {

    private static final Logger logger = LoggerFactory.getLogger(PackProvenanceService.class);
    private static final String RUNTIME = "PACK";

    @Autowired private JdbcTemplate jdbc;
    @Autowired private PackService packService;

    public record AnchorResult(boolean ok, String reason, String txHash, Long onchainId, String authorAddress, boolean placeholder) {
        static AnchorResult fail(String reason) { return new AnchorResult(false, reason, null, null, null, false); }
        static AnchorResult success(String tx, Long id, String author, boolean placeholder) {
            return new AnchorResult(true, null, tx, id, author, placeholder);
        }
    }

    /** Record deterministic SHA-256 digest provenance for an installed pack. */
    @Transactional
    public AnchorResult anchorPack(String packId) {
        Optional<PackEntry> opt = packService.getPack(packId);
        if (opt.isEmpty()) {
            return AnchorResult.fail("Pack \"" + packId + "\" is not installed");
        }
        PackEntry pack = opt.get();
        if (pack.getContentHash() == null || pack.getContentHash().isBlank()) {
            return AnchorResult.fail("Pack \"" + packId + "\" has no content hash; publish to IPFS first");
        }

        try {
            toBytes32(pack.getContentHash());
        } catch (Exception e) {
            return AnchorResult.fail("Invalid content hash: " + e.getMessage());
        }

        String hex = pack.getContentHash().startsWith("0x") ? pack.getContentHash().substring(2) : pack.getContentHash();
        String anchorDigest = "0x" + hex.substring(0, Math.min(64, hex.length()));
        Long digestId = (long) Math.abs(pack.getContentHash().hashCode());
        String author = pack.getAuthorAddress() != null && !pack.getAuthorAddress().isBlank()
            ? pack.getAuthorAddress() : "0x0";
        AnchorResult result = AnchorResult.success(anchorDigest, digestId, author, true);

        jdbc.update(
            "UPDATE plugin_registry SET anchor_tx = ?, onchain_id = ?, author_address = ?, updated_at = ? " +
            "WHERE runtime = ? AND name = ?",
            result.txHash(), result.onchainId(), result.authorAddress(), LocalDateTime.now(), RUNTIME, packId
        );
        logger.info("Pack {} provenance recorded: digest={} id={}",
            LogSanitizer.sanitize(packId), LogSanitizer.sanitize(result.txHash()), result.onchainId());
        return result;
    }

    public record ProvenanceInfo(boolean anchored, String txHash, Long onchainId, String authorAddress,
                                 String contentHash, boolean verified, boolean placeholder) {}

    public Optional<ProvenanceInfo> getProvenance(String packId) {
        Optional<PackEntry> opt = packService.getPack(packId);
        if (opt.isEmpty()) return Optional.empty();
        PackEntry pack = opt.get();

        if (pack.getAnchorTx() == null) {
            return Optional.of(new ProvenanceInfo(false, null, null, null, pack.getContentHash(), false, false));
        }

        return Optional.of(new ProvenanceInfo(
            true, pack.getAnchorTx(), pack.getOnchainId(), pack.getAuthorAddress(),
            pack.getContentHash(), false, true));
    }

    public boolean hasEntitlement(PackEntry pack, String address) {
        if (pack == null || !Boolean.TRUE.equals(pack.getPremium())) {
            return true;
        }
        if (address == null || address.isBlank()) {
            return false;
        }
        return address.equalsIgnoreCase(pack.getAuthorAddress());
    }

    public boolean hasEntitlement(String packId, String address) {
        return hasEntitlement(packService.getPack(packId).orElse(null), address);
    }

    /** Convert a 64-char hex SHA-256 digest (with or without 0x) to a 32-byte array. */
    static byte[] toBytes32(String hash) {
        String hex = hash.startsWith("0x") ? hash.substring(2) : hash;
        if (hex.length() != 64) {
            throw new IllegalArgumentException("Expected 32-byte (64 hex char) hash, got " + hex.length() + " chars");
        }
        return HexFormat.of().parseHex(hex);
    }
}
