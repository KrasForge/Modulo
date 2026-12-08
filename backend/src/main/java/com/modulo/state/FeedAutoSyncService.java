package com.modulo.state;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.remote.RemoteServices;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.UnaryOperator;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Daily feed sync on the server, so the reading inbox and the Daily Briefing are fresh in the morning
 * even when no Modulo window is open. For every owner with feed subscriptions it fetches each active
 * feed once a day (after {@code modulo.feeds.auto-sync-hour}, unless the feeds were synced since), and
 * merges the items into the {@code feeds-reading-inbox} life collection with the same rules as the app
 * (feedSubscriptions.ts): newest 20 per feed, existing items untouched, unread items older than 72 hours
 * archived (10 days for slow feeds, see {@link FeedTriage}), archived items older than 14 days dropped, and the document kept under its byte budget.
 */
@Service
public class FeedAutoSyncService {
  private static final Logger log = LoggerFactory.getLogger(FeedAutoSyncService.class);
  static final String WORKSPACE = "personal";
  static final String NAMESPACE = "workspace-life-collections";
  static final String SUBSCRIPTIONS = "feed-subscriptions";
  static final String INBOX = "feeds-reading-inbox";
  static final String SCHEMA = "modulo.workspace.life-collection";
  static final int ITEMS_PER_FEED = 20;
  static final int SUMMARY_CHARS = 400;
  static final long UNREAD_MAX_MS = 72L * 3_600_000;
  static final long ARCHIVED_KEEP_MS = 14L * 86_400_000;
  static final int BYTE_BUDGET = 850_000;
  /** Read-only sources of focus terms for triage: active research, decisions and watchlists. */
  static final String FLOW = "knowledge-flow";
  static final String WATCHLISTS = "topic-watchlists";
  static final String RESEARCH_PROJECTS = "research-projects";

  private final JdbcTemplate jdbc;
  private final PluginStateStore store;
  private final RemoteServices remote;
  private final ObjectMapper json;
  private final boolean enabled;
  private final int hour;
  private final ZoneId zone;
  private final AtomicBoolean running = new AtomicBoolean();
  private final ExecutorService fetchers = Executors.newFixedThreadPool(4, task -> { Thread thread = new Thread(task, "feed-auto-sync"); thread.setDaemon(true); return thread; });
  private final SecureRandom random = new SecureRandom();
  private final FeedTriage triage;

  public FeedAutoSyncService(JdbcTemplate jdbc, PluginStateStore store, RemoteServices remote, ObjectMapper json,
      @Value("${modulo.feeds.auto-sync.enabled:true}") boolean enabled,
      @Value("${modulo.feeds.auto-sync-hour:6}") int hour,
      @Value("${modulo.feeds.auto-sync-zone:Europe/Berlin}") String zone) {
    this.jdbc = jdbc; this.store = store; this.remote = remote; this.json = json;
    this.enabled = enabled; this.hour = Math.max(0, Math.min(23, hour)); this.zone = ZoneId.of(zone);
    this.triage = new FeedTriage(this.zone);
  }

  @PreDestroy public void close() { fetchers.shutdownNow(); }

  @Scheduled(initialDelayString = "${modulo.feeds.auto-sync.initial-delay-ms:120000}", fixedDelayString = "${modulo.feeds.auto-sync.check-ms:900000}")
  public void scheduled() {
    if (!enabled || !running.compareAndSet(false, true)) return;
    try {
      for (Long owner : jdbc.queryForList("SELECT owner_id FROM plugin_state WHERE workspace_id=? AND namespace=? AND state_key=? AND deleted=FALSE",
          Long.class, WORKSPACE, NAMESPACE, SUBSCRIPTIONS)) {
        try { syncIfDue(owner, Instant.now()); } catch (RuntimeException failure) { log.warn("Feed auto-sync failed for owner {}: {}", owner, failure.getMessage()); }
        // Triage after the daily sync and on every check, so items the app synced by hand are sorted too.
        try { triageInbox(owner, Instant.now()); } catch (RuntimeException failure) { log.warn("Feed triage failed for owner {}: {}", owner, failure.getMessage()); }
      }
    } finally { running.set(false); }
  }

  /** The moment today's sync is due: today at the configured hour, or yesterday's if that hour has not come yet. */
  Instant dueSince(Instant now) {
    ZonedDateTime local = now.atZone(zone);
    ZonedDateTime today = local.toLocalDate().atTime(hour, 0).atZone(zone);
    return (local.isBefore(today) ? today.minusDays(1) : today).toInstant();
  }

  /** Runs when no active feed has synced since the due moment. Returns whether it ran. */
  boolean syncIfDue(long owner, Instant now) {
    PluginStateStore scoped = scoped(owner);
    PluginStateStore.StateRecord subscriptions = read(scoped, SUBSCRIPTIONS);
    if (subscriptions == null || subscriptions.value() == null) return false;
    List<JsonNode> active = new ArrayList<>();
    Instant newest = Instant.EPOCH;
    for (JsonNode record : subscriptions.value().path("records")) {
      if (!"Active".equals(record.path("status").asText()) || record.path("values").path("feedUrl").asText().isBlank()) continue;
      active.add(record);
      Instant synced = instant(record.path("values").path("lastSyncAt").asText(""));
      if (synced != null && synced.isAfter(newest)) newest = synced;
    }
    if (active.isEmpty() || newest.isAfter(dueSince(now))) return false;
    sync(scoped, active, now);
    return true;
  }

  private PluginStateStore scoped(long owner) {
    return store.delegated((workspace, namespace, write) -> {
      boolean readable = NAMESPACE.equals(namespace) || (!write && (FLOW.equals(namespace) || WATCHLISTS.equals(namespace)));
      if (!WORKSPACE.equals(workspace) || !readable) throw new IllegalStateException("Invalid feed sync storage scope");
      return new PluginStateStore.Access(owner, "feed-auto-sync");
    });
  }

  /** Sorts the unread inbox into radar, headlines, digest and auto-archive (see {@link FeedTriage}). */
  boolean triageInbox(long owner, Instant now) {
    PluginStateStore scoped = scoped(owner);
    PluginStateStore.StateRecord subscriptions = read(scoped, NAMESPACE, SUBSCRIPTIONS);
    Map<String, String> overrides = new java.util.HashMap<>();
    if (subscriptions != null && subscriptions.value() != null) for (JsonNode record : subscriptions.value().path("records")) {
      String override = record.path("values").path("velocityOverride").asText("");
      if (!override.isBlank()) overrides.put(record.path("title").asText(), override);
    }
    List<String> focus = focusTerms(scoped);
    List<WatchTerms> watchlists = watchlists(scoped);
    boolean[] changed = { false };
    FeedTriage.Result[] last = { null };
    update(scoped, INBOX, current -> {
      FeedTriage.Result result = triage.triage(current.path("records"), focus, watchlists, overrides, now);
      last[0] = result;
      if (!result.changed()) return null;
      changed[0] = true;
      ObjectNode next = current.deepCopy(); next.set("records", result.records());
      return next;
    });
    FeedTriage.Result result = last[0];
    if (result != null && !result.velocity().isEmpty()) update(scoped, SUBSCRIPTIONS, current -> {
      ObjectNode next = current.deepCopy(); boolean any = false;
      for (JsonNode record : next.path("records")) {
        Double perWeek = result.velocity().get(record.path("title").asText());
        if (perWeek == null || !(record.path("values") instanceof ObjectNode values)) continue;
        String text = String.valueOf(perWeek);
        if (!text.equals(values.path("itemsPerWeek").asText())) { values.put("itemsPerWeek", text); any = true; }
      }
      return any ? next : null;
    });
    if (changed[0] && result != null) log.info("Feed triage: {} radar, {} headlines, {} digest, {} auto-archived, {} event clusters",
        result.radar(), result.headlines(), result.digest(), result.archived(), result.clusters());
    return changed[0];
  }

  /** Titles and topics of active Deep Research / Decision Support work, and active research projects. */
  List<String> focusTerms(PluginStateStore scoped) {
    List<String> terms = new ArrayList<>();
    PluginStateStore.StateRecord projects = read(scoped, NAMESPACE, RESEARCH_PROJECTS);
    if (projects != null && projects.value() != null) for (JsonNode record : projects.value().path("records"))
      if ("Active".equals(record.path("status").asText())) terms.add(record.path("title").asText());
    String after = null;
    for (int page = 0; page < 20; page++) {
      PluginStateStore.Page result;
      try { result = scoped.list(WORKSPACE, FLOW, after, 200); } catch (RuntimeException unavailable) { break; }
      for (PluginStateStore.StateRecord record : result.records()) {
        JsonNode handoff = record.value();
        if (handoff == null || record.deleted()) continue;
        String to = handoff.path("to").asText(), status = handoff.path("status").asText();
        if (!("Deep Research".equals(to) || "Decision Support".equals(to)) || !("waiting".equals(status) || "taken".equals(status))) continue;
        terms.add(handoff.path("title").asText());
        if (!handoff.path("topic").asText().isBlank()) terms.add(handoff.path("topic").asText());
      }
      if (result.nextCursor() == null) break;
      after = result.nextCursor();
    }
    terms.removeIf(String::isBlank);
    return terms;
  }

  /** Enabled topic watchlists. The workspace stores them as {version, data: {items}}. */
  static List<WatchTerms> watchlists(PluginStateStore scoped) {
    List<WatchTerms> result = new ArrayList<>();
    PluginStateStore.StateRecord record = read(scoped, WATCHLISTS, "records");
    if (record == null || record.value() == null) return result;
    for (JsonNode watch : record.value().path("data").path("items")) {
      if (!watch.path("enabled").asBoolean(true)) continue;
      List<String> terms = new ArrayList<>(), excluded = new ArrayList<>();
      watch.path("terms").forEach(term -> terms.add(term.asText()));
      watch.path("exclude").forEach(term -> excluded.add(term.asText()));
      result.add(new WatchTerms(watch.path("name").asText(), terms, excluded));
    }
    return result;
  }

  void sync(PluginStateStore scoped, List<JsonNode> active, Instant now) {
    String at = now.toString();
    List<ObjectNode> incoming = new ArrayList<>();
    Map<String, Map<String, String>> results = new ConcurrentHashMap<>();
    List<Future<?>> jobs = new ArrayList<>();
    for (JsonNode subscription : active) jobs.add(fetchers.submit(() -> {
      String id = subscription.path("id").asText();
      try {
        List<Map<String, String>> items = remote.feeds("RSS", subscription.path("values").path("feedUrl").asText());
        List<ObjectNode> records = itemsFromFeed(subscription, items, at);
        synchronized (incoming) { incoming.addAll(records); }
        results.put(id, Map.of("lastSyncAt", at, "lastCount", String.valueOf(items.size()), "lastError", ""));
      } catch (RuntimeException failure) {
        String reason = failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage();
        results.put(id, Map.of("lastSyncAt", at, "lastError", reason.length() > 300 ? reason.substring(0, 300) : reason));
      }
    }));
    for (Future<?> job : jobs) {
      try { job.get(2, TimeUnit.MINUTES); } catch (Exception ignored) { job.cancel(true); }
    }
    update(scoped, INBOX, current -> {
      ArrayNode merged = mergeInbox(current.path("records"), incoming, now.toEpochMilli());
      ObjectNode next = json.createObjectNode(); next.put("version", 1); next.set("records", merged);
      next.set("occurrenceCompletions", current.has("occurrenceCompletions") ? current.get("occurrenceCompletions") : json.createArrayNode());
      return next;
    });
    update(scoped, SUBSCRIPTIONS, current -> {
      ObjectNode next = current.deepCopy();
      for (JsonNode record : next.path("records")) {
        Map<String, String> result = results.get(record.path("id").asText());
        if (result == null || !(record.path("values") instanceof ObjectNode values)) continue;
        result.forEach(values::put);
        if (!result.containsKey("lastCount")) values.remove("lastCount");
      }
      return next;
    });
    long failed = results.values().stream().filter(result -> !result.getOrDefault("lastError", "").isEmpty()).count();
    log.info("Feed auto-sync: {} feeds, {} failed, {} items fetched", active.size(), failed, incoming.size());
  }

  /** Read, change, write with the version read; on a concurrent write, read again (three attempts). A null change writes nothing. */
  private void update(PluginStateStore scoped, String key, UnaryOperator<JsonNode> change) {
    for (int attempt = 0; attempt < 3; attempt++) {
      PluginStateStore.StateRecord current = read(scoped, key);
      boolean exists = current != null && current.value() != null;
      JsonNode value = exists ? current.value() : json.createObjectNode().put("version", 1).set("records", json.createArrayNode());
      JsonNode next = change.apply(value);
      if (next == null) return;
      try {
        scoped.put(WORKSPACE, NAMESPACE, key, exists ? current.version() : 0,
            exists ? current.schemaId() : SCHEMA, exists ? current.schemaVersion() : 1, next.toString());
        return;
      } catch (PluginStateStore.VersionConflict raced) {
        if (attempt == 2) throw raced;
      }
    }
  }

  /** The record, or null when it does not exist (or was deleted). */
  private static PluginStateStore.StateRecord read(PluginStateStore scoped, String key) { return read(scoped, NAMESPACE, key); }
  private static PluginStateStore.StateRecord read(PluginStateStore scoped, String namespace, String key) {
    try { return scoped.get(WORKSPACE, namespace, key); }
    catch (org.springframework.web.server.ResponseStatusException missing) {
      if (missing.getStatusCode() == org.springframework.http.HttpStatus.NOT_FOUND) return null;
      throw missing;
    }
  }

  // ── Merging (mirrors frontend feedSubscriptions.ts) ────────────────────────
  List<ObjectNode> itemsFromFeed(JsonNode subscription, List<Map<String, String>> items, String syncedAt) {
    List<ObjectNode> records = new ArrayList<>();
    String feedUrl = subscription.path("values").path("feedUrl").asText();
    for (Map<String, String> item : items) {
      ObjectNode record = json.createObjectNode();
      String title = item.getOrDefault("title", "");
      record.put("id", "record-" + String.format("%08x", random.nextInt()));
      record.put("title", truncate(title.isBlank() ? "Untitled feed item" : title, 500));
      record.put("status", "Unread"); record.put("category", "Article"); record.put("recurrence", "Once"); record.put("favorite", false);
      record.set("tags", json.createArrayNode()); record.set("checklist", json.createArrayNode()); record.set("log", json.createArrayNode());
      ObjectNode values = record.putObject("values");
      item.forEach((key, value) -> { if (value != null) values.put(key, value); });
      values.put("summary", truncate(plain(item.getOrDefault("summary", "")), SUMMARY_CHARS));
      values.put("source", subscription.path("title").asText());
      values.put("feedUrl", feedUrl);
      values.put("topic", subscription.path("category").asText());
      String externalId = item.getOrDefault("externalId", "");
      values.put("externalId", !externalId.isBlank() ? externalId : !item.getOrDefault("url", "").isBlank() ? item.get("url") : feedUrl + "#" + title);
      values.put("syncedAt", syncedAt);
      records.add(record);
    }
    records.sort(Comparator.comparingLong((ObjectNode record) -> time(record)).reversed());
    return records.size() > ITEMS_PER_FEED ? new ArrayList<>(records.subList(0, ITEMS_PER_FEED)) : records;
  }

  ArrayNode mergeInbox(JsonNode current, List<ObjectNode> incoming, long now) {
    Set<String> known = new HashSet<>();
    for (JsonNode record : current) known.add(record.path("values").path("externalId").asText());
    List<JsonNode> records = new ArrayList<>();
    Set<String> added = new HashSet<>();
    for (ObjectNode record : incoming) {
      String id = record.path("values").path("externalId").asText();
      if (known.contains(id) || !added.add(id)) continue;
      records.add(record);
    }
    current.forEach(records::add);
    List<JsonNode> kept = new ArrayList<>();
    for (JsonNode original : records) {
      JsonNode record = original;
      long time = time(record);
      long maxAge = "slow".equals(record.path("values").path("velocity").asText()) ? FeedTriage.SLOW_UNREAD_MAX_MS : UNREAD_MAX_MS;
      if ("Unread".equals(record.path("status").asText()) && time > 0 && time < now - maxAge) {
        ObjectNode archived = record.deepCopy(); archived.put("status", "Archived");
        ((ObjectNode) archived.path("values")).put("autoArchivedAt", Instant.ofEpochMilli(now).toString());
        record = archived;
      }
      if ("Archived".equals(record.path("status").asText()) && time > 0 && time < now - ARCHIVED_KEEP_MS) continue;
      kept.add(record);
    }
    if (size(kept) > BYTE_BUDGET) {
      List<JsonNode> keep = new ArrayList<>(); List<JsonNode> rest = new ArrayList<>();
      for (JsonNode record : kept) ("Saved".equals(record.path("status").asText()) || record.path("favorite").asBoolean() ? keep : rest).add(record);
      rest.sort(Comparator.comparingLong(this::time).reversed());
      int low = 0, high = rest.size();
      while (low < high) { int middle = (low + high + 1) / 2; List<JsonNode> trial = new ArrayList<>(keep); trial.addAll(rest.subList(0, middle)); if (size(trial) <= BYTE_BUDGET) low = middle; else high = middle - 1; }
      Set<JsonNode> survivors = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
      survivors.addAll(keep); survivors.addAll(rest.subList(0, low));
      kept.removeIf(record -> !survivors.contains(record));
    }
    ArrayNode result = json.createArrayNode(); kept.forEach(result::add);
    return result;
  }

  private int size(List<JsonNode> records) {
    ArrayNode array = json.createArrayNode(); records.forEach(array::add);
    return ("{\"version\":1,\"records\":" + array + ",\"occurrenceCompletions\":[]}").getBytes(StandardCharsets.UTF_8).length;
  }

  long time(JsonNode record) {
    Instant published = instant(record.path("values").path("publishedAt").asText(""));
    if (published != null) return published.toEpochMilli();
    Instant synced = instant(record.path("values").path("syncedAt").asText(""));
    return synced == null ? 0 : synced.toEpochMilli();
  }

  static Instant instant(String value) {
    if (value == null || value.isBlank()) return null;
    String text = value.trim();
    try { return OffsetDateTime.parse(text).toInstant(); } catch (RuntimeException ignored) { /* next format */ }
    try { return Instant.parse(text); } catch (RuntimeException ignored) { /* next format */ }
    try { return ZonedDateTime.parse(text, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant(); } catch (RuntimeException ignored) { /* next format */ }
    try { return ZonedDateTime.parse(text.replaceAll("\\s+[A-Z]{3,4}$", " GMT"), DateTimeFormatter.RFC_1123_DATE_TIME.withLocale(Locale.ENGLISH)).toInstant(); } catch (RuntimeException ignored) { /* next format */ }
    try { return LocalDate.parse(text.length() >= 10 ? text.substring(0, 10) : text).atStartOfDay(ZoneId.of("UTC")).toInstant(); } catch (RuntimeException ignored) { return null; }
  }

  static String plain(String text) {
    return text.replaceAll("<[^>]+>", " ").replace("&nbsp;", " ").replaceAll("\\s+", " ").trim();
  }

  private static String truncate(String text, int max) { return text.length() > max ? text.substring(0, max) : text; }

}
