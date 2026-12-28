package com.modulo.inboxhub;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.inboxhub.InboxHubDtos.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class InboxHubService {

  public static final String GENESIS_MERKLE_ROOT = "0".repeat(64);
  public static final String OUTBOUND_GATE_PLUGIN_ID = "inbox.outbound_comms_gate";

  public static final Set<String> VALID_ENCLAVES =
      Set.of("personal_vault", "internal_eng", "engagement_airgap", "pdk_nda_airgap");
  public static final Set<String> VALID_TLPS = Set.of("TLP:RED", "TLP:AMBER", "TLP:CLEAR");
  public static final Set<String> VALID_STREAM_KINDS =
      Set.of("reviewer_gate", "outbound_quarantine", "raw_capture", "comms_message", "waiting_clock");
  public static final Set<String> VALID_STATUSES =
      Set.of("triage", "snoozed", "buffered_quiet", "waiting_external", "signed_released", "routed", "archived");
  public static final Set<String> VALID_VERDICTS =
      Set.of("approved_signed", "waived_signed", "changes_requested", "quarantine_aborted", "enclave_purged");
  public static final Set<String> SIGNED_VERDICTS =
      Set.of("approved_signed", "waived_signed", "enclave_purged");
  public static final Set<String> VALID_ROUTE_TARGETS =
      Set.of("task", "note", "mission", "voucher", "fsrs");

  private static final List<String> DEFAULT_CANARY_TOKENS =
      List.of(
          "canary_inbox_airgap",
          "canary_airgap_",
          "engagement_airgap.bloom",
          "confidential_client_secret");

  private static final Pattern WIKILINK_PATTERN = Pattern.compile("\\[\\[([^\\]]+)\\]\\]");
  private static final Pattern ISO_DATE_PATTERN = Pattern.compile("\\b(20\\d{2}-\\d{2}-\\d{2})\\b");
  private static final Pattern DURATION_PATTERN = Pattern.compile("~(\\d{1,3})\\s*(m|min|h|hr)\\b", Pattern.CASE_INSENSITIVE);
  private static final Pattern AMOUNT_PATTERN =
      Pattern.compile("(?:€|\\$|EUR|USD)\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?(?:€|EUR|USD)", Pattern.CASE_INSENSITIVE);
  private static final Pattern IBAN_PATTERN = Pattern.compile("\\b[A-Z]{2}\\d{2}[A-Z0-9]{11,30}\\b");

  private static final Pattern EXIF_GPS_PATTERN =
      Pattern.compile("exif|gpslatitude|gpslongitude|gps\\s*tag", Pattern.CASE_INSENSITIVE);
  private static final Pattern LOCAL_PATH_PATTERN =
      Pattern.compile("/home/[a-z0-9._-]+/|/users/[a-z0-9._-]+/|c:\\\\users\\\\", Pattern.CASE_INSENSITIVE);
  private static final Pattern PDF_METADATA_PATTERN =
      Pattern.compile("/author\\s*\\(|xmp:creatortool", Pattern.CASE_INSENSITIVE);

  private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

  private static final Comparator<InboxBoundaryItemEntity> TRIAGE_SORT =
      Comparator.comparingInt((InboxBoundaryItemEntity e) -> e.getPraxisBlockerCount() != null ? e.getPraxisBlockerCount() : 0)
          .reversed()
          .thenComparingInt(e -> e.getClingoPriorityRank() != null ? e.getClingoPriorityRank() : 1000)
          .thenComparing(
              InboxBoundaryItemEntity::getSlaDueAt,
              Comparator.nullsLast(Comparator.naturalOrder()))
          .thenComparing(
              InboxBoundaryItemEntity::getCreatedAt,
              Comparator.nullsLast(Comparator.reverseOrder()));

  private final InboxBoundaryItemRepository itemRepository;
  private final InboxDecisionLedgerRepository ledgerRepository;
  private final JdbcTemplate jdbcTemplate;
  private final ObjectMapper objectMapper;

  public InboxHubService(
      InboxBoundaryItemRepository itemRepository,
      InboxDecisionLedgerRepository ledgerRepository,
      JdbcTemplate jdbcTemplate,
      ObjectMapper objectMapper) {
    this.itemRepository = itemRepository;
    this.ledgerRepository = ledgerRepository;
    this.jdbcTemplate = jdbcTemplate;
    this.objectMapper = objectMapper;
  }

  // ---------------------------------------------------------------------------
  // 1. Bootstrap (INBOX-INV-02 Enclave Opacity + INBOX-INV-05 Quiet Buffering)
  // ---------------------------------------------------------------------------

  @Transactional(readOnly = true)
  public BootstrapResponse bootstrap(long ownerId, String activeEnclaveRaw, boolean quietMode) {
    String activeEnclave = validateEnclave(activeEnclaveRaw);
    bindPostgresEnclaveContext(activeEnclave);

    Instant now = Instant.now();
    Instant clockHorizon = now.plus(72, ChronoUnit.HOURS);

    List<InboxBoundaryItemEntity> enclaveEntities =
        itemRepository.findByOwnerIdAndCustodyTier(ownerId, activeEnclave);

    List<InboxBoundaryItemEntity> activeTriage = new ArrayList<>();
    List<InboxBoundaryItemEntity> quietBuffered = new ArrayList<>();
    List<InboxBoundaryItemEntity> expiringClocks = new ArrayList<>();

    for (InboxBoundaryItemEntity entity : enclaveEntities) {
      String status = entity.getStatus();
      if ("buffered_quiet".equals(status)) {
        quietBuffered.add(entity);
      } else if ("triage".equals(status)) {
        if (quietMode && !"personal_vault".equals(activeEnclave) && !isCriticalDuringQuietMode(entity, now)) {
          quietBuffered.add(entity);
        } else {
          activeTriage.add(entity);
        }
      }

      boolean hasExpiringSla =
          entity.getSlaDueAt() != null
              && !entity.getSlaDueAt().isAfter(clockHorizon)
              && ("triage".equals(status) || "waiting_external".equals(status) || "snoozed".equals(status));
      boolean isActiveWaitingClock =
          "waiting_clock".equals(entity.getStreamKind())
              && !"archived".equals(status)
              && !"signed_released".equals(status)
              && !"routed".equals(status);
      if (hasExpiringSla || isActiveWaitingClock) {
        expiringClocks.add(entity);
      }
    }

    activeTriage.sort(TRIAGE_SORT);
    quietBuffered.sort(TRIAGE_SORT);
    expiringClocks.sort(
        Comparator.comparing(
                InboxBoundaryItemEntity::getSlaDueAt,
                Comparator.nullsLast(Comparator.naturalOrder()))
            .thenComparing(
                InboxBoundaryItemEntity::getCreatedAt,
                Comparator.nullsLast(Comparator.reverseOrder())));

    List<OpaqueForeignInboxCountDto> opaqueForeignCounts =
        loadOpaqueForeignInboxCounts(ownerId, activeEnclave, now);

    LedgerVerifyResponse ledgerState = verifyLedgerInternal(ownerId, activeEnclave);

    return new BootstrapResponse(
        activeEnclave,
        quietMode,
        activeTriage.stream().map(this::toItemDto).toList(),
        quietBuffered.size(),
        quietBuffered.stream().map(this::toItemDto).toList(),
        expiringClocks.stream().map(this::toItemDto).toList(),
        opaqueForeignCounts,
        ledgerState.todayReceiptsCount(),
        ledgerState.status(),
        ledgerState.latestMerkleRoot());
  }

  // ---------------------------------------------------------------------------
  // 2. Create / Stage Boundary Item
  // ---------------------------------------------------------------------------

  @Transactional
  public BoundaryItemDto createItem(long ownerId, CreateItemRequest req) {
    if (req == null || req.title() == null || req.title().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Item title is required");
    }

    String enclave = validateEnclave(req.custodyTier());
    bindPostgresEnclaveContext(enclave);

    String streamKind =
        req.streamKind() != null && !req.streamKind().isBlank()
            ? req.streamKind().trim().toLowerCase(Locale.ROOT)
            : "raw_capture";
    if (!VALID_STREAM_KINDS.contains(streamKind)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid streamKind: " + streamKind);
    }

    String tlp =
        req.tlp() != null && !req.tlp().isBlank()
            ? req.tlp().trim().toUpperCase(Locale.ROOT)
            : defaultTlpForEnclave(enclave);
    if (!VALID_TLPS.contains(tlp)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid TLP marking: " + tlp);
    }

    String status =
        req.status() != null && !req.status().isBlank()
            ? req.status().trim().toLowerCase(Locale.ROOT)
            : ("waiting_clock".equals(streamKind) ? "waiting_external" : "triage");
    if (!VALID_STATUSES.contains(status)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid status: " + status);
    }

    String sourcePluginId =
        req.sourcePluginId() != null && !req.sourcePluginId().isBlank()
            ? req.sourcePluginId().trim()
            : defaultPluginForStream(streamKind);

    String itemId =
        req.itemId() != null && !req.itemId().isBlank()
            ? req.itemId().trim()
            : "IBX-" + UUID.randomUUID().toString().substring(0, 12).toUpperCase(Locale.ROOT);

    String title = req.title().trim();
    String summaryPreview = req.summaryPreview() != null ? req.summaryPreview() : "";
    Map<String, Object> gatePayload =
        req.gatePayload() != null ? new LinkedHashMap<>(req.gatePayload()) : new LinkedHashMap<>();

    ExtractedEntitiesDto extracted =
        extractEntities(
            title + "\n" + summaryPreview,
            req.missionId(),
            req.captureKind(),
            req.audioDurationLabel());

    String gatePayloadJson = writeJson(gatePayload);
    String artifactSha =
        req.artifactSha256() != null && !req.artifactSha256().isBlank()
            ? req.artifactSha256().trim()
            : sha256Hex(enclave + "|" + streamKind + "|" + sourcePluginId + "|" + title + "|" + summaryPreview + "|" + gatePayloadJson);

    OpsecPreflightDto preflight;
    if ("outbound_quarantine".equals(streamKind)) {
      String recipient = stringField(gatePayload, "recipient");
      String body = stringField(gatePayload, "body");
      if (body == null || body.isBlank()) {
        body = summaryPreview;
      }
      preflight =
          evaluateOpsecPreflight(
              enclave,
              tlp,
              title,
              summaryPreview,
              body,
              recipient,
              stringField(gatePayload, "pgpFingerprint"),
              stringListField(gatePayload, "bloomTokens"));
    } else {
      preflight = defaultCleanPreflight(tlp);
    }

    Instant now = Instant.now();
    InboxBoundaryItemEntity entity = new InboxBoundaryItemEntity();
    entity.setItemId(itemId);
    entity.setOwnerId(ownerId);
    entity.setCustodyTier(enclave);
    entity.setTlp(tlp);
    entity.setStreamKind(streamKind);
    entity.setSourcePluginId(sourcePluginId);
    entity.setStatus(status);
    entity.setTitle(title);
    entity.setSummaryPreview(summaryPreview);
    entity.setArtifactSha256(artifactSha);
    entity.setPraxisBlockerCount(req.praxisBlockerCount() != null ? Math.max(0, req.praxisBlockerCount()) : 0);
    entity.setClingoPriorityRank(req.clingoPriorityRank() != null ? req.clingoPriorityRank() : 1000);
    entity.setContactId(blankToNull(req.contactId()));
    entity.setMissionId(blankToNull(req.missionId()));
    entity.setOpsecPreflight(writeJson(preflight));
    entity.setExtractedEntities(writeJson(extracted));
    entity.setGatePayload(gatePayloadJson);
    entity.setSlaDueAt(req.slaDueAt());
    entity.setSnoozedUntil(req.snoozedUntil());
    entity.setCreatedAt(now);
    entity.setUpdatedAt(now);

    return toItemDto(itemRepository.saveAndFlush(entity));
  }

  // ---------------------------------------------------------------------------
  // 3. Patch Item (Status, Snooze, Undo, Edit, OPSEC Metadata Scrub)
  // ---------------------------------------------------------------------------

  @Transactional
  public BoundaryItemDto updateItem(long ownerId, String itemId, UpdateItemRequest req) {
    if (req == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Update payload is required");
    }
    InboxBoundaryItemEntity entity =
        itemRepository
            .findByOwnerIdAndItemId(ownerId, itemId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "BoundaryItemNotFound"));

    bindPostgresEnclaveContext(entity.getCustodyTier());

    if (req.status() != null && !req.status().isBlank()) {
      String status = req.status().trim().toLowerCase(Locale.ROOT);
      if (!VALID_STATUSES.contains(status)) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid status: " + status);
      }
      entity.setStatus(status);
    }
    if (req.snoozedUntil() != null) {
      entity.setSnoozedUntil(req.snoozedUntil());
    }
    if (req.slaDueAt() != null) {
      entity.setSlaDueAt(req.slaDueAt());
    }
    if (req.tlp() != null && !req.tlp().isBlank()) {
      String tlp = req.tlp().trim().toUpperCase(Locale.ROOT);
      if (!VALID_TLPS.contains(tlp)) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid TLP marking: " + tlp);
      }
      entity.setTlp(tlp);
    }

    boolean contentChanged = false;
    if (req.title() != null && !req.title().isBlank()) {
      entity.setTitle(req.title().trim());
      contentChanged = true;
    }
    if (req.summaryPreview() != null) {
      entity.setSummaryPreview(req.summaryPreview());
      contentChanged = true;
    }

    Map<String, Object> gatePayload = new LinkedHashMap<>(readJsonMap(entity.getGatePayload()));
    if (req.gatePayload() != null) {
      gatePayload.putAll(req.gatePayload());
      contentChanged = true;
    }

    if (Boolean.TRUE.equals(req.scrubMetadata())) {
      entity.setSummaryPreview(scrubOpsecText(entity.getSummaryPreview()));
      for (String key : List.of("body", "content", "draft")) {
        Object val = gatePayload.get(key);
        if (val instanceof String s) {
          gatePayload.put(key, scrubOpsecText(s));
        }
      }
      List<String> bloomTokens =
          req.bloomTokens() != null ? req.bloomTokens() : stringListField(gatePayload, "bloomTokens");
      String recipient = stringField(gatePayload, "recipient");
      String body = stringField(gatePayload, "body");
      if (body == null || body.isBlank()) {
        body = entity.getSummaryPreview();
      }
      OpsecPreflightDto preflight =
          evaluateOpsecPreflight(
              entity.getCustodyTier(),
              entity.getTlp(),
              entity.getTitle(),
              entity.getSummaryPreview(),
              body,
              recipient,
              stringField(gatePayload, "pgpFingerprint"),
              bloomTokens);
      entity.setOpsecPreflight(writeJson(preflight));
      contentChanged = true;
    }

    if (contentChanged) {
      ExtractedEntitiesDto existingExtracted = readExtractedEntities(entity.getExtractedEntities());
      ExtractedEntitiesDto reExtracted =
          extractEntities(
              entity.getTitle() + "\n" + entity.getSummaryPreview(),
              entity.getMissionId(),
              existingExtracted.captureKind(),
              existingExtracted.audioDurationLabel());
      entity.setExtractedEntities(writeJson(reExtracted));
      String payloadJson = writeJson(gatePayload);
      entity.setGatePayload(payloadJson);
      if ("outbound_quarantine".equals(entity.getStreamKind())) {
        String recipient = stringField(gatePayload, "recipient");
        String body = stringField(gatePayload, "body");
        if (body == null || body.isBlank()) {
          body = entity.getSummaryPreview();
        }
        entity.setArtifactSha256(
            sha256Hex(
                entity.getCustodyTier()
                    + "|"
                    + entity.getTlp()
                    + "|"
                    + (recipient != null ? recipient : "")
                    + "|"
                    + entity.getTitle()
                    + "|"
                    + body));
      } else {
        entity.setArtifactSha256(
            sha256Hex(
                entity.getCustodyTier()
                    + "|"
                    + entity.getStreamKind()
                    + "|"
                    + entity.getSourcePluginId()
                    + "|"
                    + entity.getTitle()
                    + "|"
                    + entity.getSummaryPreview()
                    + "|"
                    + payloadJson));
      }
    }

    entity.setUpdatedAt(Instant.now());
    return toItemDto(itemRepository.saveAndFlush(entity));
  }

  // ---------------------------------------------------------------------------
  // 4. Route Staged Capture (task | note | mission | voucher | fsrs)
  // ---------------------------------------------------------------------------

  @Transactional
  public RouteCaptureResponse routeCapture(long ownerId, String itemId, RouteCaptureRequest req) {
    if (req == null || req.target() == null || req.target().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Capture route target is required");
    }
    String target = req.target().trim().toLowerCase(Locale.ROOT);
    if (!VALID_ROUTE_TARGETS.contains(target)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid route target: " + target);
    }

    InboxBoundaryItemEntity entity =
        itemRepository
            .findByOwnerIdAndItemId(ownerId, itemId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "BoundaryItemNotFound"));

    bindPostgresEnclaveContext(entity.getCustodyTier());

    String previousStatus = entity.getStatus();
    String suffix = UUID.randomUUID().toString().substring(0, 8).toUpperCase(Locale.ROOT);
    String targetEntityId;
    String targetLabel;
    switch (target) {
      case "task" -> {
        targetEntityId = req.destinationRef() != null && !req.destinationRef().isBlank()
            ? req.destinationRef().trim()
            : "PARA-TASK-" + suffix;
        targetLabel = "PARA Task (" + targetEntityId + ")";
      }
      case "note" -> {
        targetEntityId = req.destinationRef() != null && !req.destinationRef().isBlank()
            ? req.destinationRef().trim()
            : "notes/inbox-" + suffix.toLowerCase(Locale.ROOT) + ".md";
        targetLabel = "Vault Note (" + targetEntityId + ")";
      }
      case "mission" -> {
        targetEntityId = req.destinationRef() != null && !req.destinationRef().isBlank()
            ? req.destinationRef().trim()
            : "M-" + suffix;
        targetLabel = "Mission Blueprint (" + targetEntityId + ")";
      }
      case "voucher" -> {
        targetEntityId = req.destinationRef() != null && !req.destinationRef().isBlank()
            ? req.destinationRef().trim()
            : "VOUCHER-" + suffix;
        targetLabel = "Beancount Voucher (" + targetEntityId + ")";
      }
      case "fsrs" -> {
        targetEntityId = req.destinationRef() != null && !req.destinationRef().isBlank()
            ? req.destinationRef().trim()
            : "FSRS-" + suffix;
        targetLabel = "FSRS-6 Card (" + targetEntityId + ")";
      }
      default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid route target: " + target);
    }

    Map<String, Object> gatePayload = new LinkedHashMap<>(readJsonMap(entity.getGatePayload()));
    gatePayload.put("routedTarget", target);
    gatePayload.put("routedEntityId", targetEntityId);
    gatePayload.put("routedLabel", targetLabel);
    gatePayload.put("previousStatus", previousStatus);
    if (req.notes() != null && !req.notes().isBlank()) {
      gatePayload.put("routingNotes", req.notes().trim());
    }
    gatePayload.put("routedAt", Instant.now().toString());

    entity.setGatePayload(writeJson(gatePayload));
    entity.setStatus("routed");
    entity.setUpdatedAt(Instant.now());

    InboxBoundaryItemEntity saved = itemRepository.saveAndFlush(entity);
    return new RouteCaptureResponse(
        saved.getItemId(),
        target,
        targetEntityId,
        targetLabel,
        previousStatus,
        saved.getStatus(),
        true,
        toItemDto(saved));
  }

  // ---------------------------------------------------------------------------
  // 5. Outbound Airlock Staging (#187 TLP + #073 Bloom + #082 EXIF/Path Scrub)
  // ---------------------------------------------------------------------------

  @Transactional
  public BoundaryItemDto stageOutbound(long ownerId, StageOutboundRequest req) {
    if (req == null || req.title() == null || req.title().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Outbound title is required");
    }

    String enclave = validateEnclave(req.custodyTier());
    bindPostgresEnclaveContext(enclave);

    String tlp =
        req.tlp() != null && !req.tlp().isBlank()
            ? req.tlp().trim().toUpperCase(Locale.ROOT)
            : defaultTlpForEnclave(enclave);
    if (!VALID_TLPS.contains(tlp)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid TLP marking: " + tlp);
    }

    String title = req.title().trim();
    String body = req.body() != null ? req.body() : "";
    String summaryPreview =
        req.summaryPreview() != null && !req.summaryPreview().isBlank()
            ? req.summaryPreview()
            : (body.length() > 240 ? body.substring(0, 240) : body);
    String recipient = req.recipient() != null ? req.recipient().trim() : "";

    OpsecPreflightDto preflight =
        evaluateOpsecPreflight(
            enclave,
            tlp,
            title,
            summaryPreview,
            body,
            recipient,
            blankToNull(req.pgpFingerprint()),
            req.bloomTokens());

    Map<String, Object> gatePayload =
        req.gatePayload() != null ? new LinkedHashMap<>(req.gatePayload()) : new LinkedHashMap<>();
    gatePayload.put("recipient", recipient);
    gatePayload.put("body", body);
    if (req.channel() != null && !req.channel().isBlank()) {
      gatePayload.put("channel", req.channel().trim());
    }
    if (req.pgpFingerprint() != null && !req.pgpFingerprint().isBlank()) {
      gatePayload.put("pgpFingerprint", req.pgpFingerprint().trim());
    }
    if (req.bloomTokens() != null && !req.bloomTokens().isEmpty()) {
      gatePayload.put("bloomTokens", req.bloomTokens());
    }

    String itemId =
        req.itemId() != null && !req.itemId().isBlank()
            ? req.itemId().trim()
            : "OUT-" + UUID.randomUUID().toString().substring(0, 12).toUpperCase(Locale.ROOT);

    String artifactSha =
        sha256Hex(enclave + "|" + tlp + "|" + recipient + "|" + title + "|" + body);

    ExtractedEntitiesDto extracted =
        extractEntities(title + "\n" + summaryPreview + "\n" + body, req.missionId(), null, null);

    Instant now = Instant.now();
    InboxBoundaryItemEntity entity = new InboxBoundaryItemEntity();
    entity.setItemId(itemId);
    entity.setOwnerId(ownerId);
    entity.setCustodyTier(enclave);
    entity.setTlp(tlp);
    entity.setStreamKind("outbound_quarantine");
    entity.setSourcePluginId(OUTBOUND_GATE_PLUGIN_ID);
    entity.setStatus("triage");
    entity.setTitle(title);
    entity.setSummaryPreview(summaryPreview);
    entity.setArtifactSha256(artifactSha);
    entity.setPraxisBlockerCount(0);
    entity.setClingoPriorityRank(100);
    entity.setContactId(blankToNull(req.contactId()));
    entity.setMissionId(blankToNull(req.missionId()));
    entity.setOpsecPreflight(writeJson(preflight));
    entity.setExtractedEntities(writeJson(extracted));
    entity.setGatePayload(writeJson(gatePayload));
    entity.setSlaDueAt(req.slaDueAt());
    entity.setCreatedAt(now);
    entity.setUpdatedAt(now);

    return toItemDto(itemRepository.saveAndFlush(entity));
  }

  // ---------------------------------------------------------------------------
  // 6. Gate Decision & Merkle Ledger Append (409 ArtifactDrift + 422 OPSEC)
  // ---------------------------------------------------------------------------

  @Transactional
  public GateDecideResponse decideGate(long ownerId, String itemId, GateDecideRequest req) {
    if (req == null || req.verdict() == null || req.verdict().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Gate verdict is required");
    }
    String verdict = req.verdict().trim().toLowerCase(Locale.ROOT);
    if (!VALID_VERDICTS.contains(verdict)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid gate verdict: " + verdict);
    }

    InboxBoundaryItemEntity item =
        itemRepository
            .findByOwnerIdAndItemId(ownerId, itemId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "BoundaryItemNotFound"));

    bindPostgresEnclaveContext(item.getCustodyTier());

    // SAB-INBOX-04: 409 ArtifactDrift guard
    String currentSha = item.getArtifactSha256();
    String expectedSha = req.expectedArtifactSha256() != null ? req.expectedArtifactSha256().trim() : "";
    if (currentSha != null && !currentSha.isBlank() && !currentSha.equals(expectedSha)) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "ArtifactDrift");
    }

    // SAB-INBOX-03: 422 OpsecPreflightFailed guard on outbound release
    if ("outbound_quarantine".equals(item.getStreamKind()) && "approved_signed".equals(verdict)) {
      OpsecPreflightDto preflight = readOpsecPreflight(item.getOpsecPreflight(), item.getTlp());
      if (!preflight.tlpCeilingPass() || !preflight.bloomClean() || !preflight.metadataScrubbed()) {
        throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "OpsecPreflightFailed");
      }
    }

    String signerKeyId = req.signerKeyId() != null ? req.signerKeyId().trim() : "";
    String signature = req.ed25519Signature() != null ? req.ed25519Signature().trim() : "";
    if (SIGNED_VERDICTS.contains(verdict)) {
      if (signerKeyId.isBlank() || signature.isBlank()) {
        throw new ResponseStatusException(
            HttpStatus.BAD_REQUEST, "signerKeyId and ed25519Signature are required for signed verdicts");
      }
    } else {
      if (signerKeyId.isBlank()) {
        signerKeyId = "operator-local";
      }
      if (signature.isBlank()) {
        signature = "unsigned-" + verdict;
      }
    }

    String prevMerkleRoot =
        ledgerRepository
            .findTopByOwnerIdAndCustodyTierOrderBySeqNoDesc(ownerId, item.getCustodyTier())
            .map(InboxDecisionLedgerEntity::getEntryMerkleRoot)
            .orElse(GENESIS_MERKLE_ROOT);

    String receiptId = "RCP-" + UUID.randomUUID().toString().substring(0, 12).toUpperCase(Locale.ROOT);
    String gatePluginId = item.getSourcePluginId();
    String effectiveSha = (currentSha != null && !currentSha.isBlank()) ? currentSha : expectedSha;
    String entryMerkleRoot =
        computeEntryMerkleRoot(
            prevMerkleRoot, receiptId, gatePluginId, verdict, effectiveSha, signature);

    Map<String, Object> canonicalPayload = new LinkedHashMap<>();
    if (req.canonicalPayload() != null) {
      canonicalPayload.putAll(req.canonicalPayload());
    }
    canonicalPayload.put("itemId", item.getItemId());
    canonicalPayload.put("title", item.getTitle());
    canonicalPayload.put("streamKind", item.getStreamKind());
    canonicalPayload.put("verdict", verdict);
    if (req.rationale() != null && !req.rationale().isBlank()) {
      canonicalPayload.put("rationale", req.rationale().trim());
    }

    Instant now = Instant.now();
    InboxDecisionLedgerEntity ledgerEntry = new InboxDecisionLedgerEntity();
    ledgerEntry.setReceiptId(receiptId);
    ledgerEntry.setOwnerId(ownerId);
    ledgerEntry.setCustodyTier(item.getCustodyTier());
    ledgerEntry.setGatePluginId(gatePluginId);
    ledgerEntry.setBoundaryItemId(item.getItemId());
    ledgerEntry.setVerdict(verdict);
    ledgerEntry.setArtifactSha256(effectiveSha);
    ledgerEntry.setCanonicalPayload(writeJson(canonicalPayload));
    ledgerEntry.setSignerKeyId(signerKeyId);
    ledgerEntry.setEd25519Signature(signature);
    ledgerEntry.setPrevMerkleRoot(prevMerkleRoot);
    ledgerEntry.setEntryMerkleRoot(entryMerkleRoot);
    ledgerEntry.setSignedAt(now);

    InboxDecisionLedgerEntity savedLedger = ledgerRepository.saveAndFlush(ledgerEntry);

    String nextStatus =
        switch (verdict) {
          case "approved_signed", "waived_signed" -> "signed_released";
          case "changes_requested" -> "triage";
          case "quarantine_aborted", "enclave_purged" -> "archived";
          default -> item.getStatus();
        };
    item.setStatus(nextStatus);
    item.setUpdatedAt(now);
    InboxBoundaryItemEntity savedItem = itemRepository.saveAndFlush(item);

    return new GateDecideResponse(
        savedItem.getItemId(),
        savedItem.getStatus(),
        toLedgerDto(savedLedger),
        toItemDto(savedItem));
  }

  // ---------------------------------------------------------------------------
  // 7. Merkle Decision Ledger Verification (INBOX-INV-06 / SAB-INBOX-04)
  // ---------------------------------------------------------------------------

  @Transactional(readOnly = true)
  public LedgerVerifyResponse verifyLedger(long ownerId, String activeEnclaveRaw) {
    String activeEnclave = validateEnclave(activeEnclaveRaw);
    bindPostgresEnclaveContext(activeEnclave);
    return verifyLedgerInternal(ownerId, activeEnclave);
  }

  private LedgerVerifyResponse verifyLedgerInternal(long ownerId, String activeEnclave) {
    List<InboxDecisionLedgerEntity> rows =
        ledgerRepository.findByOwnerIdAndCustodyTierOrderBySeqNoAsc(ownerId, activeEnclave);

    if (rows.isEmpty()) {
      return new LedgerVerifyResponse(
          true, "EMPTY", 0, 0, 0, GENESIS_MERKLE_ROOT, null, null, List.of());
    }

    LocalDate todayUtc = LocalDate.now(ZoneOffset.UTC);
    boolean valid = true;
    int verifiedCount = 0;
    int todayReceiptsCount = 0;
    Long brokenSeqNo = null;
    String brokenReason = null;
    String expectedPrev = GENESIS_MERKLE_ROOT;

    List<LedgerEntryDto> dtos = new ArrayList<>(rows.size());
    for (InboxDecisionLedgerEntity row : rows) {
      dtos.add(toLedgerDto(row));
      if (row.getSignedAt() != null
          && row.getSignedAt().atZone(ZoneOffset.UTC).toLocalDate().equals(todayUtc)) {
        todayReceiptsCount++;
      }

      boolean prevMatches = expectedPrev.equals(row.getPrevMerkleRoot());
      String recomputed =
          computeEntryMerkleRoot(
              row.getPrevMerkleRoot(),
              row.getReceiptId(),
              row.getGatePluginId(),
              row.getVerdict(),
              row.getArtifactSha256(),
              row.getEd25519Signature());
      boolean entryMatches = recomputed.equals(row.getEntryMerkleRoot());

      if (prevMatches && entryMatches) {
        if (valid) {
          verifiedCount++;
        }
      } else if (valid) {
        valid = false;
        brokenSeqNo = row.getSeqNo();
        brokenReason =
            !prevMatches
                ? "prevMerkleRoot linkage mismatch at seqNo " + row.getSeqNo()
                : "entryMerkleRoot digest mismatch at seqNo " + row.getSeqNo();
      }

      expectedPrev = row.getEntryMerkleRoot();
    }

    String latestRoot = rows.get(rows.size() - 1).getEntryMerkleRoot();
    String status = valid ? "VERIFIED" : "MERKLE_CHAIN_BROKEN";

    return new LedgerVerifyResponse(
        valid,
        status,
        rows.size(),
        verifiedCount,
        todayReceiptsCount,
        latestRoot,
        brokenSeqNo,
        brokenReason,
        dtos);
  }

  // ---------------------------------------------------------------------------
  // Internal Helpers: RLS Binding, Opaque Foreign Counts, OPSEC & Entities
  // ---------------------------------------------------------------------------

  private void bindPostgresEnclaveContext(String activeEnclave) {
    if (!isPostgreSql()) return;
    jdbcTemplate.queryForObject(
        "select set_config('modulo.active_enclave', ?, true)",
        (rs, rowNum) -> rs.getString(1),
        activeEnclave);
  }

  private List<OpaqueForeignInboxCountDto> loadOpaqueForeignInboxCounts(
      long ownerId, String activeEnclave, Instant now) {
    if (isPostgreSql()) {
      return jdbcTemplate.query(
          "select custody_tier, pending_gates_count, urgent_sla_count "
              + "from public.get_opaque_foreign_inbox_counts(?, ?) order by custody_tier asc",
          (rs, rowNum) ->
              new OpaqueForeignInboxCountDto(
                  rs.getString("custody_tier"),
                  rs.getLong("pending_gates_count"),
                  rs.getLong("urgent_sla_count")),
          ownerId,
          activeEnclave);
    }

    // H2 / unit-test parity fallback: strictly projects ONLY opaque counts per foreign enclave
    Instant urgentCutoff = now.plus(24, ChronoUnit.HOURS);
    Map<String, long[]> countsByTier = new TreeMap<>();
    for (InboxBoundaryItemEntity item :
        itemRepository.findByOwnerIdAndCustodyTierNot(ownerId, activeEnclave)) {
      long[] pair = countsByTier.computeIfAbsent(item.getCustodyTier(), k -> new long[2]);
      String kind = item.getStreamKind();
      String status = item.getStatus();
      if (("reviewer_gate".equals(kind) || "outbound_quarantine".equals(kind))
          && "triage".equals(status)) {
        pair[0]++;
      }
      if (item.getSlaDueAt() != null
          && !item.getSlaDueAt().isAfter(urgentCutoff)
          && ("triage".equals(status) || "waiting_external".equals(status))) {
        pair[1]++;
      }
    }

    List<OpaqueForeignInboxCountDto> out = new ArrayList<>(countsByTier.size());
    for (Map.Entry<String, long[]> entry : countsByTier.entrySet()) {
      out.add(
          new OpaqueForeignInboxCountDto(
              entry.getKey(), entry.getValue()[0], entry.getValue()[1]));
    }
    return out;
  }

  private boolean isPostgreSql() {
    try {
      var ds = jdbcTemplate.getDataSource();
      if (ds == null) return false;
      try (var conn = ds.getConnection()) {
        String name = conn.getMetaData().getDatabaseProductName();
        return name != null && name.toLowerCase(Locale.ROOT).contains("postgres");
      }
    } catch (Exception ignored) {
      return false;
    }
  }

  private static boolean isCriticalDuringQuietMode(InboxBoundaryItemEntity entity, Instant now) {
    String kind = entity.getStreamKind();
    if (!"reviewer_gate".equals(kind) && !"outbound_quarantine".equals(kind)) {
      return false;
    }
    int blockers = entity.getPraxisBlockerCount() != null ? entity.getPraxisBlockerCount() : 0;
    int rank = entity.getClingoPriorityRank() != null ? entity.getClingoPriorityRank() : 1000;
    boolean imminentSla =
        entity.getSlaDueAt() != null && !entity.getSlaDueAt().isAfter(now.plus(4, ChronoUnit.HOURS));
    return blockers >= 2 || rank <= 10 || imminentSla;
  }

  static OpsecPreflightDto evaluateOpsecPreflight(
      String custodyTier,
      String tlp,
      String title,
      String summaryPreview,
      String body,
      String recipient,
      String pgpFingerprint,
      List<String> suppliedBloomTokens) {

    String combinedBody =
        (title != null ? title : "")
            + "\n"
            + (summaryPreview != null ? summaryPreview : "")
            + "\n"
            + (body != null ? body : "");
    String lowerAll = (combinedBody + "\n" + (recipient != null ? recipient : "")).toLowerCase(Locale.ROOT);

    // #187 TLP ceiling: TLP:RED cannot transmit externally from airgap enclaves
    boolean isAirgap =
        "engagement_airgap".equals(custodyTier) || "pdk_nda_airgap".equals(custodyTier);
    boolean hasRecipient = recipient != null && !recipient.isBlank();
    boolean tlpCeilingPass = !("TLP:RED".equals(tlp) && isAirgap && hasRecipient);
    String tlpCeilingDetail =
        tlpCeilingPass
            ? "TLP ceiling verified (" + tlp + ")"
            : "Blocked: " + tlp + " cannot transmit externally from " + custodyTier;

    // #073 Airgap Bloom token + default canary detector
    Set<String> tokensToCheck = new LinkedHashSet<>(DEFAULT_CANARY_TOKENS);
    if (suppliedBloomTokens != null) {
      for (String tok : suppliedBloomTokens) {
        if (tok != null) {
          String clean = tok.trim().toLowerCase(Locale.ROOT);
          if (clean.length() >= 4) {
            tokensToCheck.add(clean);
          }
        }
      }
    }
    int bloomHitCount = 0;
    for (String tok : tokensToCheck) {
      if (lowerAll.contains(tok)) {
        bloomHitCount++;
      }
    }
    boolean bloomClean = bloomHitCount == 0;

    // #082 EXIF / GPS / local host path / PDF metadata check
    List<String> metadataIssues = new ArrayList<>();
    if (EXIF_GPS_PATTERN.matcher(combinedBody).find()) {
      metadataIssues.add("Unstripped EXIF / GPS tag detected");
    }
    if (LOCAL_PATH_PATTERN.matcher(combinedBody).find()) {
      metadataIssues.add("Local host filesystem path leak detected");
    }
    if (PDF_METADATA_PATTERN.matcher(combinedBody).find()) {
      metadataIssues.add("Raw PDF/XMP author metadata detected");
    }
    boolean metadataScrubbed = metadataIssues.isEmpty();

    boolean recipientVerified = recipient != null && recipient.contains("@");
    String recipientDomain =
        recipientVerified ? recipient.substring(recipient.indexOf('@') + 1) : null;

    return new OpsecPreflightDto(
        tlpCeilingPass,
        tlpCeilingDetail,
        bloomClean,
        bloomHitCount,
        metadataScrubbed,
        metadataIssues,
        recipientVerified,
        recipientDomain,
        pgpFingerprint,
        Instant.now());
  }

  static String scrubOpsecText(String text) {
    if (text == null || text.isBlank()) return text == null ? "" : text;
    return text
        .replaceAll("(?i)EXIF[^\\n]*|GPSLatitude[^\\n]*|GPSLongitude[^\\n]*|GPS\\s*tag[^\\n]*", "[SCRUBBED_METADATA]")
        .replaceAll("(?i)/home/[a-z0-9._-]+/[^\\s\"']*", "[SCRUBBED_PATH]")
        .replaceAll("(?i)/Users/[a-z0-9._-]+/[^\\s\"']*", "[SCRUBBED_PATH]")
        .replaceAll("(?i)C:\\\\Users\\\\[^\\s\"']*", "[SCRUBBED_PATH]")
        .replaceAll("(?i)/Author\\s*\\([^)]*\\)|xmp:CreatorTool[^\\n]*", "[SCRUBBED_METADATA]");
  }

  static ExtractedEntitiesDto extractEntities(
      String text, String suggestedMission, String captureKind, String audioDurationLabel) {
    String input = text != null ? text : "";

    Set<String> wikilinks = new LinkedHashSet<>();
    Matcher wm = WIKILINK_PATTERN.matcher(input);
    while (wm.find()) {
      wikilinks.add(wm.group(1).trim());
    }

    Set<String> isoDates = new LinkedHashSet<>();
    Matcher dm = ISO_DATE_PATTERN.matcher(input);
    while (dm.find()) {
      isoDates.add(dm.group(1));
    }

    Integer durationMinutes = null;
    Matcher durM = DURATION_PATTERN.matcher(input);
    if (durM.find()) {
      int n = Integer.parseInt(durM.group(1));
      String unit = durM.group(2).toLowerCase(Locale.ROOT);
      durationMinutes = unit.startsWith("h") ? n * 60 : n;
    }

    Set<String> amounts = new LinkedHashSet<>();
    Matcher am = AMOUNT_PATTERN.matcher(input);
    while (am.find()) {
      amounts.add(am.group().trim());
    }

    Set<String> ibans = new LinkedHashSet<>();
    Matcher im = IBAN_PATTERN.matcher(input);
    while (im.find()) {
      ibans.add(im.group().trim());
    }

    return new ExtractedEntitiesDto(
        new ArrayList<>(wikilinks),
        new ArrayList<>(isoDates),
        durationMinutes,
        new ArrayList<>(amounts),
        new ArrayList<>(ibans),
        blankToNull(suggestedMission),
        blankToNull(captureKind),
        blankToNull(audioDurationLabel));
  }

  static String computeEntryMerkleRoot(
      String prevMerkleRoot,
      String receiptId,
      String gatePluginId,
      String verdict,
      String artifactSha256,
      String ed25519Signature) {
    return sha256Hex(
        prevMerkleRoot
            + "|"
            + receiptId
            + "|"
            + gatePluginId
            + "|"
            + verdict
            + "|"
            + artifactSha256
            + "|"
            + ed25519Signature);
  }

  private BoundaryItemDto toItemDto(InboxBoundaryItemEntity e) {
    return new BoundaryItemDto(
        e.getItemId(),
        e.getCustodyTier(),
        e.getTlp(),
        e.getStreamKind(),
        e.getSourcePluginId(),
        e.getStatus(),
        e.getTitle(),
        e.getSummaryPreview(),
        e.getArtifactSha256(),
        e.getPraxisBlockerCount() != null ? e.getPraxisBlockerCount() : 0,
        e.getClingoPriorityRank() != null ? e.getClingoPriorityRank() : 1000,
        e.getContactId(),
        e.getMissionId(),
        readOpsecPreflight(e.getOpsecPreflight(), e.getTlp()),
        readExtractedEntities(e.getExtractedEntities()),
        readJsonMap(e.getGatePayload()),
        e.getSlaDueAt(),
        e.getSnoozedUntil(),
        e.getCreatedAt(),
        e.getUpdatedAt());
  }

  private LedgerEntryDto toLedgerDto(InboxDecisionLedgerEntity e) {
    return new LedgerEntryDto(
        e.getSeqNo() != null ? e.getSeqNo() : 0L,
        e.getReceiptId(),
        e.getCustodyTier(),
        e.getGatePluginId(),
        e.getBoundaryItemId(),
        e.getVerdict(),
        e.getArtifactSha256(),
        readJsonMap(e.getCanonicalPayload()),
        e.getSignerKeyId(),
        e.getEd25519Signature(),
        e.getPrevMerkleRoot(),
        e.getEntryMerkleRoot(),
        e.getSignedAt());
  }

  private OpsecPreflightDto defaultCleanPreflight(String tlp) {
    return new OpsecPreflightDto(
        true,
        "TLP ceiling verified (" + tlp + ")",
        true,
        0,
        true,
        List.of(),
        null,
        null,
        null,
        Instant.now());
  }

  private OpsecPreflightDto readOpsecPreflight(String json, String fallbackTlp) {
    if (json == null || json.isBlank() || "{}".equals(json.trim())) {
      return defaultCleanPreflight(fallbackTlp);
    }
    try {
      OpsecPreflightDto parsed = objectMapper.readValue(json, OpsecPreflightDto.class);
      if (parsed.metadataIssues() == null) {
        return new OpsecPreflightDto(
            parsed.tlpCeilingPass(),
            parsed.tlpCeilingDetail(),
            parsed.bloomClean(),
            parsed.bloomHitCount(),
            parsed.metadataScrubbed(),
            List.of(),
            parsed.recipientVerified(),
            parsed.recipientDomain(),
            parsed.pgpFingerprint(),
            parsed.checkedAt());
      }
      return parsed;
    } catch (Exception e) {
      return defaultCleanPreflight(fallbackTlp);
    }
  }

  private ExtractedEntitiesDto readExtractedEntities(String json) {
    if (json == null || json.isBlank() || "{}".equals(json.trim())) {
      return new ExtractedEntitiesDto(List.of(), List.of(), null, List.of(), List.of(), null, null, null);
    }
    try {
      ExtractedEntitiesDto parsed = objectMapper.readValue(json, ExtractedEntitiesDto.class);
      return new ExtractedEntitiesDto(
          parsed.wikilinks() != null ? parsed.wikilinks() : List.of(),
          parsed.isoDates() != null ? parsed.isoDates() : List.of(),
          parsed.durationMinutes(),
          parsed.amounts() != null ? parsed.amounts() : List.of(),
          parsed.ibans() != null ? parsed.ibans() : List.of(),
          parsed.suggestedMission(),
          parsed.captureKind(),
          parsed.audioDurationLabel());
    } catch (Exception e) {
      return new ExtractedEntitiesDto(List.of(), List.of(), null, List.of(), List.of(), null, null, null);
    }
  }

  private static String validateEnclave(String raw) {
    String val = (raw == null || raw.isBlank()) ? "internal_eng" : raw.trim().toLowerCase(Locale.ROOT);
    if (!VALID_ENCLAVES.contains(val)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid custody enclave: " + raw);
    }
    return val;
  }

  private static String defaultTlpForEnclave(String enclave) {
    return switch (enclave) {
      case "personal_vault" -> "TLP:CLEAR";
      case "internal_eng" -> "TLP:AMBER";
      default -> "TLP:RED";
    };
  }

  private static String defaultPluginForStream(String streamKind) {
    return switch (streamKind) {
      case "reviewer_gate" -> "inbox.ed25519_signer_gate";
      case "outbound_quarantine" -> OUTBOUND_GATE_PLUGIN_ID;
      case "comms_message" -> "comms.email_jmap_imap_bridge";
      case "waiting_clock" -> "inbox.delegation_waiting_for";
      default -> "capture.clipper";
    };
  }

  private static String blankToNull(String value) {
    return (value == null || value.isBlank()) ? null : value.trim();
  }

  private static String stringField(Map<String, Object> map, String key) {
    Object val = map.get(key);
    return val instanceof String s ? s : null;
  }

  @SuppressWarnings("unchecked")
  private static List<String> stringListField(Map<String, Object> map, String key) {
    Object val = map.get(key);
    if (val instanceof List<?> raw) {
      List<String> out = new ArrayList<>();
      for (Object o : raw) {
        if (o instanceof String s) {
          out.add(s);
        }
      }
      return out;
    }
    return List.of();
  }

  private String writeJson(Object obj) {
    try {
      return objectMapper.writeValueAsString(obj);
    } catch (Exception e) {
      return "{}";
    }
  }

  private Map<String, Object> readJsonMap(String json) {
    if (json == null || json.isBlank()) return Collections.emptyMap();
    try {
      return objectMapper.readValue(json, MAP_TYPE);
    } catch (Exception e) {
      return Collections.emptyMap();
    }
  }

  static String sha256Hex(String value) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(md.digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }
}
