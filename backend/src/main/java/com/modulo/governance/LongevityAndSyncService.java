package com.modulo.governance;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0019 / ADR-0020 Wave 4 Longevity &amp; Sync Closure service:
 * <ul>
 *   <li><b>{@code #193} {@code core_ops.mobile_offline_crdt_sync}:</b> deterministic
 *       LWW-Element-Set / vector-clock CRDT delta merge ({@link #mergeDeltas(List)}) mathematically
 *       guaranteeing commutativity, associativity, and idempotency across Desktop/Android offline
 *       edits while enforcing enclave custody boundaries.</li>
 *   <li><b>{@code #197} {@code core_ops.universal_export_archiver}:</b> generates a verifiable,
 *       standards-compliant POSIX USTAR {@code .tar.gz} sovereign exit-hatch archive containing
 *       100% plain-text Markdown + YAML frontmatter, BibTeX citations, Beancount double-entry
 *       ledger, Parquet manifest metadata, and {@code MANIFEST.sha256} (zero proprietary binary
 *       lock-in, strict custody/TLP filtering).</li>
 * </ul>
 */
@Service
public class LongevityAndSyncService {

  public static final String PLUGIN_CRDT_SYNC = "core_ops.mobile_offline_crdt_sync";
  public static final int PLUGIN_NUM_CRDT_SYNC = 193;
  public static final String PLUGIN_EXPORT_ARCHIVER = "core_ops.universal_export_archiver";
  public static final int PLUGIN_NUM_EXPORT_ARCHIVER = 197;

  public static final String CODE_CUSTODY_SYNC_DENIED = "CUSTODY_SYNC_DENIED";
  public static final String CODE_CUSTODY_EXPORT_DENIED = "CUSTODY_EXPORT_DENIED";

  private static final Set<String> AIRGAPPED_ENCLAVES =
      Set.of("engagement_airgap", "pdk_nda_airgap");
  private static final Set<String> ALLOWED_SYNC_ENCLAVES =
      Set.of("personal_vault", "internal_eng");
  private static final long DETERMINISTIC_TAR_MTIME_SEC = 1766707200L; // 2025-12-26T00:00:00Z

  // ---------------------------------------------------------------------------
  // #193 Offline CRDT Delta-Sync (LWW-Element-Set + Vector Clock)
  // ---------------------------------------------------------------------------

  public record CrdtDelta(
      @JsonProperty("entity_id") @JsonAlias("entityId") String entityId,
      String field,
      String value,
      boolean tombstone,
      @JsonProperty("hlc_millis") @JsonAlias("hlcMillis") long hlcMillis,
      @JsonProperty("logical_counter") @JsonAlias("logicalCounter") int logicalCounter,
      @JsonProperty("replica_id") @JsonAlias("replicaId") String replicaId,
      @JsonProperty("vector_clock") @JsonAlias("vectorClock") Map<String, Long> vectorClock,
      String enclave) {}

  public record CrdtConflictRecord(
      @JsonProperty("entity_id") String entityId,
      String field,
      @JsonProperty("winner_replica") String winnerReplica,
      @JsonProperty("loser_replicas") List<String> loserReplicas,
      String resolution) {}

  public record CrdtMergeRequest(List<CrdtDelta> deltas) {}

  public record CrdtMergeResult(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("merged_entries") List<CrdtDelta> mergedEntries,
      @JsonProperty("active_values") Map<String, String> activeValues,
      @JsonProperty("tombstoned_keys") List<String> tombstonedKeys,
      @JsonProperty("merged_vector_clock") Map<String, Long> mergedVectorClock,
      @JsonProperty("conflict_queue") List<CrdtConflictRecord> conflictQueue,
      @JsonProperty("state_digest") String stateDigest) {}

  /**
   * Strict total order over {@link CrdtDelta} for a given {@code (entityId, field)} key. Because
   * this comparator is total, antisymmetric, and transitive, taking the maximum element per key is
   * guaranteed to be commutative, associative, and idempotent.
   */
  private static final Comparator<CrdtDelta> LWW_TOTAL_ORDER =
      Comparator.comparingLong(CrdtDelta::hlcMillis)
          .thenComparingInt(CrdtDelta::logicalCounter)
          .thenComparing(CrdtDelta::tombstone)
          .thenComparing(d -> nullToEmpty(d.replicaId()))
          .thenComparing(d -> nullToEmpty(d.value()));

  /**
   * Deterministic LWW-Element-Set + vector-clock merge across arbitrary Desktop/Android offline
   * deltas.
   */
  public CrdtMergeResult mergeDeltas(List<CrdtDelta> deltas) {
    if (deltas == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "DeltasRequired");
    }

    TreeMap<String, List<CrdtDelta>> byKey = new TreeMap<>();
    TreeMap<String, Long> mergedClock = new TreeMap<>();

    for (CrdtDelta raw : deltas) {
      if (raw == null || isBlank(raw.entityId()) || isBlank(raw.field()) || isBlank(raw.replicaId())) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidCrdtDelta");
      }
      String enclave =
          isBlank(raw.enclave()) ? "personal_vault" : raw.enclave().trim().toLowerCase(Locale.ROOT);
      if (AIRGAPPED_ENCLAVES.contains(enclave) || !ALLOWED_SYNC_ENCLAVES.contains(enclave)) {
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, CODE_CUSTODY_SYNC_DENIED);
      }

      TreeMap<String, Long> normalizedClock = new TreeMap<>();
      if (raw.vectorClock() != null) {
        for (Map.Entry<String, Long> e : raw.vectorClock().entrySet()) {
          if (!isBlank(e.getKey()) && e.getValue() != null && e.getValue() >= 0L) {
            String replica = e.getKey().trim();
            long tick = e.getValue();
            normalizedClock.merge(replica, tick, Math::max);
            mergedClock.merge(replica, tick, Math::max);
          }
        }
      }
      // Always reflect replica's own logical tick in both per-delta and merged clocks
      long replicaTick = Math.max(1L, raw.logicalCounter());
      normalizedClock.merge(raw.replicaId().trim(), replicaTick, Math::max);
      mergedClock.merge(raw.replicaId().trim(), replicaTick, Math::max);

      CrdtDelta normalized =
          new CrdtDelta(
              raw.entityId().trim(),
              raw.field().trim(),
              raw.tombstone() ? null : raw.value(),
              raw.tombstone(),
              raw.hlcMillis(),
              raw.logicalCounter(),
              raw.replicaId().trim(),
              Collections.unmodifiableMap(normalizedClock),
              enclave);

      String compositeKey = normalized.entityId() + "::" + normalized.field();
      byKey.computeIfAbsent(compositeKey, k -> new ArrayList<>()).add(normalized);
    }

    List<CrdtDelta> winners = new ArrayList<>(byKey.size());
    Map<String, String> activeValues = new LinkedHashMap<>();
    List<String> tombstonedKeys = new ArrayList<>();
    List<CrdtConflictRecord> conflicts = new ArrayList<>();

    for (Map.Entry<String, List<CrdtDelta>> entry : byKey.entrySet()) {
      List<CrdtDelta> candidates = entry.getValue();
      CrdtDelta winner = candidates.stream().max(LWW_TOTAL_ORDER).orElseThrow();

      // Merge per-key vector clock pointwise so repeated/reordered merges preserve identical winner clock
      TreeMap<String, Long> keyClock = new TreeMap<>();
      TreeSet<String> concurrentLosers = new TreeSet<>();
      for (CrdtDelta candidate : candidates) {
        candidate.vectorClock().forEach((k, v) -> keyClock.merge(k, v, Math::max));
        if (!sameEffectiveState(candidate, winner)
            && !winner.replicaId().equals(candidate.replicaId())
            && areConcurrent(candidate.vectorClock(), winner.vectorClock())) {
          concurrentLosers.add(candidate.replicaId());
        }
      }

      CrdtDelta canonicalWinner =
          new CrdtDelta(
              winner.entityId(),
              winner.field(),
              winner.value(),
              winner.tombstone(),
              winner.hlcMillis(),
              winner.logicalCounter(),
              winner.replicaId(),
              Collections.unmodifiableMap(keyClock),
              winner.enclave());
      winners.add(canonicalWinner);

      if (canonicalWinner.tombstone()) {
        tombstonedKeys.add(entry.getKey());
      } else {
        activeValues.put(entry.getKey(), nullToEmpty(canonicalWinner.value()));
      }

      if (!concurrentLosers.isEmpty()) {
        conflicts.add(
            new CrdtConflictRecord(
                canonicalWinner.entityId(),
                canonicalWinner.field(),
                canonicalWinner.replicaId(),
                List.copyOf(concurrentLosers),
                "LWW_HLC_REPLICA_DETERMINISTIC"));
      }
    }

    String stateDigest = computeStateDigest(winners, mergedClock);

    return new CrdtMergeResult(
        PLUGIN_CRDT_SYNC,
        PLUGIN_NUM_CRDT_SYNC,
        Collections.unmodifiableList(winners),
        Collections.unmodifiableMap(activeValues),
        Collections.unmodifiableList(tombstonedKeys),
        Collections.unmodifiableMap(mergedClock),
        Collections.unmodifiableList(conflicts),
        stateDigest);
  }

  private static boolean sameEffectiveState(CrdtDelta a, CrdtDelta b) {
    return a.tombstone() == b.tombstone()
        && Objects.equals(a.value(), b.value())
        && a.hlcMillis() == b.hlcMillis()
        && a.logicalCounter() == b.logicalCounter();
  }

  private static boolean areConcurrent(Map<String, Long> a, Map<String, Long> b) {
    if (a.isEmpty() || b.isEmpty()) {
      return true;
    }
    boolean aGreater = false;
    boolean bGreater = false;
    TreeSet<String> keys = new TreeSet<>();
    keys.addAll(a.keySet());
    keys.addAll(b.keySet());
    for (String key : keys) {
      long av = a.getOrDefault(key, 0L);
      long bv = b.getOrDefault(key, 0L);
      if (av > bv) aGreater = true;
      if (bv > av) bGreater = true;
    }
    return aGreater && bGreater;
  }

  private static String computeStateDigest(
      List<CrdtDelta> winners, Map<String, Long> mergedClock) {
    StringBuilder sb = new StringBuilder("crdt-state-v1|");
    for (CrdtDelta d : winners) {
      sb.append(d.entityId())
          .append(':')
          .append(d.field())
          .append('=')
          .append(d.tombstone() ? "<TOMBSTONE>" : nullToEmpty(d.value()))
          .append('@')
          .append(d.hlcMillis())
          .append('#')
          .append(d.logicalCounter())
          .append('/')
          .append(d.replicaId())
          .append(';');
    }
    sb.append("|vc=");
    mergedClock.forEach((k, v) -> sb.append(k).append(':').append(v).append(','));
    return sha256Prefixed(sb.toString());
  }

  // ---------------------------------------------------------------------------
  // #197 Plain-Text Archival Exit-Hatch Tarball Exporter (.tar.gz)
  // ---------------------------------------------------------------------------

  public record ExportNoteRecord(
      String id,
      String title,
      String markdownBody,
      List<String> tags,
      String enclave,
      String tlp,
      @JsonProperty("updated_at") @JsonAlias("updatedAt") String updatedAt) {}

  public record ExportCitationRecord(
      @JsonProperty("cite_key") @JsonAlias("citeKey") String citeKey,
      @JsonProperty("entry_type") @JsonAlias("entryType") String entryType,
      String author,
      String title,
      int year,
      String venue,
      String enclave,
      String tlp) {}

  public record ExportBeancountTransaction(
      String date,
      String narration,
      @JsonProperty("debit_account") @JsonAlias("debitAccount") String debitAccount,
      @JsonProperty("credit_account") @JsonAlias("creditAccount") String creditAccount,
      String amount,
      String currency,
      String enclave,
      String tlp) {}

  public record ExportParquetTableMeta(
      @JsonProperty("table_name") @JsonAlias("tableName") String tableName,
      @JsonProperty("row_count") @JsonAlias("rowCount") long rowCount,
      @JsonProperty("schema_columns") @JsonAlias("schemaColumns") Map<String, String> schemaColumns,
      @JsonProperty("parquet_file_sha256") @JsonAlias("parquetFileSha256")
          String parquetFileSha256,
      String enclave,
      String tlp) {}

  public record ArchivalExportRequest(
      @JsonProperty("archive_name") @JsonAlias("archiveName") String archiveName,
      @JsonProperty("target_tlp") @JsonAlias("targetTlp") String targetTlp,
      @JsonProperty("allowed_enclaves") @JsonAlias("allowedEnclaves") List<String> allowedEnclaves,
      List<ExportNoteRecord> notes,
      List<ExportCitationRecord> citations,
      List<ExportBeancountTransaction> ledgerEntries,
      List<ExportParquetTableMeta> parquetTables) {}

  public record ArchivalExportResult(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("archive_filename") String archiveFilename,
      @JsonProperty("target_tlp") String targetTlp,
      @JsonProperty("plain_text_only") boolean plainTextOnly,
      @JsonProperty("included_files") List<String> includedFiles,
      @JsonProperty("excluded_by_custody_count") int excludedByCustodyCount,
      @JsonProperty("manifest_sha256") String manifestSha256,
      @JsonProperty("tarball_sha256") String tarballSha256,
      @JsonProperty("tarball_size_bytes") int tarballSizeBytes,
      @JsonProperty("tarball_base64") String tarballBase64,
      @JsonIgnore byte[] tarballBytes) {}

  public record VerifiedArchiveReport(
      boolean valid,
      int fileCount,
      Map<String, String> files,
      Map<String, String> manifestDigests,
      List<String> violations) {}

  /**
   * Generates a verifiable POSIX USTAR {@code .tar.gz} archival exit-hatch bundle with 100%
   * plain-text artifacts (Markdown+YAML, BibTeX, Beancount, Parquet JSON manifest, and
   * {@code MANIFEST.sha256}), filtering out air-gapped and over-classified records by custody/TLP.
   */
  public ArchivalExportResult exportArchivalTarball(ArchivalExportRequest request) {
    if (request == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ExportRequestRequired");
    }

    String targetTlp =
        isBlank(request.targetTlp())
            ? "TLP:RED"
            : request.targetTlp().trim().toUpperCase(Locale.ROOT);
    int targetTlpRank = tlpRank(targetTlp);
    if (targetTlpRank < 0) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidTargetTlp");
    }

    // #197 core_ops.universal_export_archiver forbids air-gapped enclaves from ever entering an archive.
    Set<String> allowedEnclaves = new TreeSet<>();
    if (request.allowedEnclaves() == null || request.allowedEnclaves().isEmpty()) {
      allowedEnclaves.add("personal_vault");
      allowedEnclaves.add("internal_eng");
      allowedEnclaves.add("public_publish");
    } else {
      for (String enc : request.allowedEnclaves()) {
        if (isBlank(enc)) continue;
        String clean = enc.trim().toLowerCase(Locale.ROOT);
        if (AIRGAPPED_ENCLAVES.contains(clean)) {
          throw new ResponseStatusException(HttpStatus.FORBIDDEN, CODE_CUSTODY_EXPORT_DENIED);
        }
        allowedEnclaves.add(clean);
      }
    }

    TreeMap<String, byte[]> files = new TreeMap<>();
    int excludedCount = 0;

    // 1. Markdown notes + YAML frontmatter
    if (request.notes() != null) {
      for (ExportNoteRecord note : request.notes()) {
        if (note == null || isBlank(note.id())) continue;
        if (!isRecordAllowed(note.enclave(), note.tlp(), targetTlpRank, allowedEnclaves)) {
          excludedCount++;
          continue;
        }
        String slug = sanitizeSlug(note.id());
        StringBuilder md = new StringBuilder();
        md.append("---\n");
        md.append("id: ").append(yamlScalar(note.id())).append('\n');
        md.append("title: ").append(yamlScalar(isBlank(note.title()) ? note.id() : note.title())).append('\n');
        md.append("enclave: ").append(yamlScalar(defaultEnclave(note.enclave()))).append('\n');
        md.append("tlp: ").append(yamlScalar(defaultTlp(note.tlp()))).append('\n');
        md.append("updated_at: ").append(yamlScalar(isBlank(note.updatedAt()) ? "2026-12-26T00:00:00Z" : note.updatedAt())).append('\n');
        md.append("tags: [");
        if (note.tags() != null && !note.tags().isEmpty()) {
          md.append(
              String.join(
                  ", ",
                  note.tags().stream().filter(t -> !isBlank(t)).map(LongevityAndSyncService::yamlScalar).toList()));
        }
        md.append("]\n---\n\n");
        md.append(nullToEmpty(note.markdownBody())).append('\n');
        files.put("notes/" + slug + ".md", md.toString().getBytes(StandardCharsets.UTF_8));
      }
    }

    // 2. BibTeX citations
    StringBuilder bib = new StringBuilder("% Modulo Sovereign Exit-Hatch BibTeX Archive (#197)\n");
    if (request.citations() != null) {
      for (ExportCitationRecord cite : request.citations()) {
        if (cite == null || isBlank(cite.citeKey())) continue;
        if (!isRecordAllowed(cite.enclave(), cite.tlp(), targetTlpRank, allowedEnclaves)) {
          excludedCount++;
          continue;
        }
        String entryType = isBlank(cite.entryType()) ? "misc" : sanitizeSlug(cite.entryType());
        bib.append('@').append(entryType).append('{').append(sanitizeSlug(cite.citeKey())).append(",\n");
        bib.append("  author = {").append(escapeBibtex(cite.author())).append("},\n");
        bib.append("  title  = {").append(escapeBibtex(cite.title())).append("},\n");
        bib.append("  year   = {").append(cite.year() > 0 ? cite.year() : 2026).append("},\n");
        bib.append("  venue  = {").append(escapeBibtex(cite.venue())).append("}\n");
        bib.append("}\n\n");
      }
    }
    files.put("citations/references.bib", bib.toString().getBytes(StandardCharsets.UTF_8));

    // 3. Beancount plain-text double-entry ledger
    StringBuilder bc = new StringBuilder("; Modulo Sovereign Exit-Hatch Beancount Ledger (#197)\n");
    bc.append("option \"title\" \"Modulo Sovereign Vault Ledger\"\n");
    bc.append("option \"operating_currency\" \"USD\"\n\n");
    if (request.ledgerEntries() != null) {
      for (ExportBeancountTransaction tx : request.ledgerEntries()) {
        if (tx == null || isBlank(tx.date()) || isBlank(tx.debitAccount()) || isBlank(tx.creditAccount())) {
          continue;
        }
        if (!isRecordAllowed(tx.enclave(), tx.tlp(), targetTlpRank, allowedEnclaves)) {
          excludedCount++;
          continue;
        }
        String cur = isBlank(tx.currency()) ? "USD" : tx.currency().trim().toUpperCase(Locale.ROOT);
        String amt = isBlank(tx.amount()) ? "0.00" : tx.amount().trim();
        bc.append(tx.date().trim())
            .append(" * \"")
            .append(nullToEmpty(tx.narration()).replace("\"", "'"))
            .append("\"\n");
        bc.append("  ").append(tx.debitAccount().trim()).append("  ").append(amt).append(' ').append(cur).append('\n');
        bc.append("  ").append(tx.creditAccount().trim()).append("  -").append(amt).append(' ').append(cur).append("\n\n");
      }
    }
    files.put("finance/ledger.beancount", bc.toString().getBytes(StandardCharsets.UTF_8));

    // 4. Parquet manifest metadata (plain-text JSON)
    StringBuilder pq = new StringBuilder("{\n  \"schema\": \"modulo.exit_hatch.parquet_manifest-v1\",\n  \"tables\": [\n");
    List<ExportParquetTableMeta> allowedTables = new ArrayList<>();
    if (request.parquetTables() != null) {
      for (ExportParquetTableMeta table : request.parquetTables()) {
        if (table == null || isBlank(table.tableName())) continue;
        if (!isRecordAllowed(table.enclave(), table.tlp(), targetTlpRank, allowedEnclaves)) {
          excludedCount++;
          continue;
        }
        allowedTables.add(table);
      }
    }
    for (int i = 0; i < allowedTables.size(); i++) {
      ExportParquetTableMeta t = allowedTables.get(i);
      pq.append("    {\n");
      pq.append("      \"table_name\": ").append(jsonQuote(t.tableName())).append(",\n");
      pq.append("      \"row_count\": ").append(Math.max(0L, t.rowCount())).append(",\n");
      pq.append("      \"parquet_file_sha256\": ").append(jsonQuote(nullToEmpty(t.parquetFileSha256()))).append(",\n");
      pq.append("      \"columns\": {");
      if (t.schemaColumns() != null && !t.schemaColumns().isEmpty()) {
        TreeMap<String, String> sortedCols = new TreeMap<>(t.schemaColumns());
        boolean firstCol = true;
        for (Map.Entry<String, String> col : sortedCols.entrySet()) {
          if (!firstCol) pq.append(", ");
          firstCol = false;
          pq.append(jsonQuote(col.getKey())).append(": ").append(jsonQuote(col.getValue()));
        }
      }
      pq.append("}\n    }");
      if (i + 1 < allowedTables.size()) pq.append(',');
      pq.append('\n');
    }
    pq.append("  ]\n}\n");
    files.put("analytics/parquet_manifest.json", pq.toString().getBytes(StandardCharsets.UTF_8));

    // 5. README.txt
    String readme =
        "Modulo Sovereign Exit-Hatch Archive (#197 core_ops.universal_export_archiver)\n"
            + "Format: 100% plain-text (Markdown+YAML, BibTeX, Beancount, Parquet JSON manifest).\n"
            + "Target TLP Ceiling: " + targetTlp + "\n"
            + "Verify integrity: sha256sum -c MANIFEST.sha256\n";
    files.put("README.txt", readme.getBytes(StandardCharsets.UTF_8));

    // 6. MANIFEST.sha256 covering every other file in deterministic lexicographical order
    StringBuilder manifestBuilder = new StringBuilder();
    for (Map.Entry<String, byte[]> entry : files.entrySet()) {
      manifestBuilder
          .append(rawSha256Hex(entry.getValue()))
          .append("  ")
          .append(entry.getKey())
          .append('\n');
    }
    byte[] manifestBytes = manifestBuilder.toString().getBytes(StandardCharsets.UTF_8);
    String manifestSha256 = "sha256:" + rawSha256Hex(manifestBytes);
    files.put("MANIFEST.sha256", manifestBytes);

    byte[] tarGzBytes = writeTarGz(files);
    String tarballSha256 = "sha256:" + rawSha256Hex(tarGzBytes);
    String baseName = isBlank(request.archiveName()) ? "modulo-exit-hatch" : sanitizeSlug(request.archiveName());

    return new ArchivalExportResult(
        PLUGIN_EXPORT_ARCHIVER,
        PLUGIN_NUM_EXPORT_ARCHIVER,
        baseName + ".tar.gz",
        targetTlp,
        true,
        List.copyOf(files.keySet()),
        excludedCount,
        manifestSha256,
        tarballSha256,
        tarGzBytes.length,
        Base64.getEncoder().encodeToString(tarGzBytes),
        tarGzBytes);
  }

  /**
   * Decompresses a POSIX USTAR {@code .tar.gz} exit-hatch archive and verifies every entry's
   * SHA-256 digest against {@code MANIFEST.sha256}.
   */
  public VerifiedArchiveReport readAndVerifyTarball(byte[] tarGzBytes) {
    if (tarGzBytes == null || tarGzBytes.length == 0) {
      return new VerifiedArchiveReport(false, 0, Map.of(), Map.of(), List.of("Empty archive"));
    }
    TreeMap<String, String> extracted = new TreeMap<>();
    TreeMap<String, byte[]> rawEntries = new TreeMap<>();
    List<String> violations = new ArrayList<>();

    try (GZIPInputStream gzis = new GZIPInputStream(new ByteArrayInputStream(tarGzBytes))) {
      byte[] header = new byte[512];
      while (true) {
        int read = readFully(gzis, header);
        if (read == 0 || isAllZero(header)) {
          break;
        }
        if (read < 512) {
          violations.add("Truncated TAR header.");
          break;
        }
        String name = readNullTerminatedAscii(header, 0, 100);
        String prefix = readNullTerminatedAscii(header, 345, 155);
        String fullPath = prefix.isEmpty() ? name : prefix + "/" + name;
        long size = parseOctal(header, 124, 12);
        if (size < 0 || size > 64 * 1024 * 1024) {
          violations.add("Invalid TAR entry size for " + fullPath);
          break;
        }
        byte[] content = new byte[(int) size];
        if (readFully(gzis, content) != size) {
          violations.add("Truncated TAR entry payload for " + fullPath);
          break;
        }
        int pad = (int) ((512 - (size % 512)) % 512);
        if (pad > 0) {
          byte[] discard = new byte[pad];
          readFully(gzis, discard);
        }
        rawEntries.put(fullPath, content);
        extracted.put(fullPath, new String(content, StandardCharsets.UTF_8));
      }
    } catch (IOException e) {
      violations.add("Failed to decompress/parse .tar.gz: " + e.getMessage());
      return new VerifiedArchiveReport(false, 0, Map.of(), Map.of(), List.copyOf(violations));
    }

    String manifestText = extracted.get("MANIFEST.sha256");
    TreeMap<String, String> manifestDigests = new TreeMap<>();
    if (manifestText == null) {
      violations.add("Missing MANIFEST.sha256");
    } else {
      for (String line : manifestText.split("\n")) {
        if (line.isBlank()) continue;
        String[] parts = line.split("  ", 2);
        if (parts.length != 2) {
          violations.add("Malformed MANIFEST.sha256 line: " + line);
          continue;
        }
        manifestDigests.put(parts[1], parts[0]);
      }

      for (Map.Entry<String, String> expected : manifestDigests.entrySet()) {
        byte[] actual = rawEntries.get(expected.getKey());
        if (actual == null) {
          violations.add("Manifest file missing from tarball: " + expected.getKey());
        } else {
          String actualHex = rawSha256Hex(actual);
          if (!actualHex.equals(expected.getValue())) {
            violations.add("SHA-256 mismatch for " + expected.getKey());
          }
        }
      }
      for (String presentPath : rawEntries.keySet()) {
        if (!"MANIFEST.sha256".equals(presentPath) && !manifestDigests.containsKey(presentPath)) {
          violations.add("Unlisted file in tarball: " + presentPath);
        }
      }
    }

    return new VerifiedArchiveReport(
        violations.isEmpty(),
        extracted.size(),
        Collections.unmodifiableMap(extracted),
        Collections.unmodifiableMap(manifestDigests),
        Collections.unmodifiableList(violations));
  }

  // ---------------------------------------------------------------------------
  // POSIX USTAR TAR.GZ Writer & Helpers
  // ---------------------------------------------------------------------------

  private static byte[] writeTarGz(Map<String, byte[]> files) {
    try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
        GZIPOutputStream gzos = new GZIPOutputStream(baos)) {
      for (Map.Entry<String, byte[]> entry : files.entrySet()) {
        String path = entry.getKey();
        byte[] content = entry.getValue();
        byte[] header = buildUstarHeader(path, content.length);
        gzos.write(header);
        gzos.write(content);
        int remainder = content.length % 512;
        if (remainder != 0) {
          gzos.write(new byte[512 - remainder]);
        }
      }
      // Standard TAR EOF marker: two 512-byte zero blocks
      gzos.write(new byte[1024]);
      gzos.finish();
      return baos.toByteArray();
    } catch (IOException e) {
      throw new IllegalStateException("Failed to build archival .tar.gz", e);
    }
  }

  private static byte[] buildUstarHeader(String path, int size) {
    byte[] header = new byte[512];
    writeAscii(header, 0, 100, path);
    writeOctal(header, 100, 8, 0644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, size);
    writeOctal(header, 136, 12, DETERMINISTIC_TAR_MTIME_SEC);
    // Checksum field filled with spaces during computation
    for (int i = 148; i < 156; i++) {
      header[i] = ' ';
    }
    header[156] = '0'; // regular file
    writeAscii(header, 257, 6, "ustar\0");
    writeAscii(header, 263, 2, "00");
    writeAscii(header, 265, 32, "modulo");
    writeAscii(header, 297, 32, "modulo");

    long checksum = 0;
    for (byte b : header) {
      checksum += (b & 0xFF);
    }
    String chkStr = String.format(Locale.ROOT, "%06o\0 ", checksum);
    writeAscii(header, 148, 8, chkStr);
    return header;
  }

  private static void writeAscii(byte[] buf, int offset, int maxLen, String value) {
    byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
    int len = Math.min(bytes.length, maxLen);
    System.arraycopy(bytes, 0, buf, offset, len);
  }

  private static void writeOctal(byte[] buf, int offset, int fieldLen, long value) {
    String fmt = String.format(Locale.ROOT, "%0" + (fieldLen - 1) + "o", value);
    writeAscii(buf, offset, fieldLen - 1, fmt);
    buf[offset + fieldLen - 1] = 0;
  }

  private static int readFully(GZIPInputStream in, byte[] buf) throws IOException {
    int total = 0;
    while (total < buf.length) {
      int n = in.read(buf, total, buf.length - total);
      if (n < 0) break;
      total += n;
    }
    return total;
  }

  private static boolean isAllZero(byte[] buf) {
    for (byte b : buf) {
      if (b != 0) return false;
    }
    return true;
  }

  private static String readNullTerminatedAscii(byte[] buf, int offset, int maxLen) {
    int end = offset;
    while (end < offset + maxLen && buf[end] != 0) {
      end++;
    }
    return new String(buf, offset, end - offset, StandardCharsets.UTF_8).trim();
  }

  private static long parseOctal(byte[] buf, int offset, int len) {
    String s = readNullTerminatedAscii(buf, offset, len).trim();
    if (s.isEmpty()) return 0L;
    return Long.parseLong(s, 8);
  }

  private static boolean isRecordAllowed(
      String rawEnclave, String rawTlp, int targetTlpRank, Set<String> allowedEnclaves) {
    String enclave = defaultEnclave(rawEnclave);
    if (AIRGAPPED_ENCLAVES.contains(enclave) || !allowedEnclaves.contains(enclave)) {
      return false;
    }
    // personal_vault is strictly TLP:RED and cannot be exported into a TLP:CLEAR/TLP:AMBER bundle
    String effectiveTlp =
        "personal_vault".equals(enclave) ? "TLP:RED" : defaultTlp(rawTlp);
    int recordRank = tlpRank(effectiveTlp);
    return recordRank >= 0 && recordRank <= targetTlpRank;
  }

  /** Lower rank = more open: TLP:CLEAR(0) < TLP:AMBER(1) < TLP:RED(2). */
  private static int tlpRank(String tlp) {
    return switch (tlp) {
      case "TLP:CLEAR" -> 0;
      case "TLP:AMBER" -> 1;
      case "TLP:RED" -> 2;
      default -> -1;
    };
  }

  private static String defaultEnclave(String raw) {
    return isBlank(raw) ? "personal_vault" : raw.trim().toLowerCase(Locale.ROOT);
  }

  private static String defaultTlp(String raw) {
    return isBlank(raw) ? "TLP:RED" : raw.trim().toUpperCase(Locale.ROOT);
  }

  private static String sanitizeSlug(String raw) {
    String s = raw.trim().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9._-]+", "-");
    s = s.replaceAll("^-+|-+$", "");
    return s.isEmpty() ? "entry" : s;
  }

  private static String yamlScalar(String value) {
    String clean = nullToEmpty(value).replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ");
    return "\"" + clean + "\"";
  }

  private static String escapeBibtex(String value) {
    return nullToEmpty(value).replace("{", "\\{").replace("}", "\\}");
  }

  private static String jsonQuote(String value) {
    return "\"" + nullToEmpty(value).replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
  }

  public static String sha256Prefixed(String text) {
    return "sha256:" + rawSha256Hex(nullToEmpty(text).getBytes(StandardCharsets.UTF_8));
  }

  public static String rawSha256Hex(byte[] bytes) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(md.digest(bytes));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  private static boolean isBlank(String value) {
    return value == null || value.isBlank();
  }

  private static String nullToEmpty(String value) {
    return value == null ? "" : value;
  }
}
