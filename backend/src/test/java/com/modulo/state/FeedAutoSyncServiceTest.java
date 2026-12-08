package com.modulo.state;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.remote.RemoteServices;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class FeedAutoSyncServiceTest {
  private final ObjectMapper json = new ObjectMapper();
  private final PluginStateStore store = mock(PluginStateStore.class);
  private final PluginStateStore scoped = mock(PluginStateStore.class);
  private final RemoteServices remote = mock(RemoteServices.class);
  private final FeedAutoSyncService service = new FeedAutoSyncService(null, store, remote, json, true, 6, "Europe/Berlin");

  private ObjectNode item(String id, String status, String publishedAt) {
    ObjectNode record = json.createObjectNode().put("id", id).put("title", id).put("status", status).put("favorite", false);
    record.putObject("values").put("externalId", id).put("publishedAt", publishedAt);
    return record;
  }
  private PluginStateStore.StateRecord state(String key, long version, JsonNode value) {
    return new PluginStateStore.StateRecord(key, FeedAutoSyncService.SCHEMA, 1, version, value, false, "", "");
  }

  @Test
  void syncIsDueOncePerDayAfterTheConfiguredHour() {
    Instant morning = Instant.parse("2026-11-24T05:30:00Z"); // 06:30 in Berlin
    assertThat(service.dueSince(morning)).isEqualTo(Instant.parse("2026-11-24T05:00:00Z"));
    Instant night = Instant.parse("2026-11-24T03:00:00Z"); // 04:00 in Berlin: yesterday's slot
    assertThat(service.dueSince(night)).isEqualTo(Instant.parse("2026-11-23T05:00:00Z"));
  }

  @Test
  void parsesTheDateFormatsFeedsUse() {
    assertThat(FeedAutoSyncService.instant("2026-11-23T10:00:00Z")).isEqualTo(Instant.parse("2026-11-23T10:00:00Z"));
    assertThat(FeedAutoSyncService.instant("2026-11-23T11:00:00+01:00")).isEqualTo(Instant.parse("2026-11-23T10:00:00Z"));
    assertThat(FeedAutoSyncService.instant("Mon, 23 Nov 2026 10:00:00 GMT")).isEqualTo(Instant.parse("2026-11-23T10:00:00Z"));
    assertThat(FeedAutoSyncService.instant("Mon, 23 Nov 2026 10:00:00 +0000")).isEqualTo(Instant.parse("2026-11-23T10:00:00Z"));
    assertThat(FeedAutoSyncService.instant("2026")).isNull();
    assertThat(FeedAutoSyncService.instant("")).isNull();
  }

  @Test
  void mergeKeepsExistingItemsArchivesStaleUnreadAndDropsOldArchived() {
    long now = Instant.parse("2026-11-23T12:00:00Z").toEpochMilli();
    ArrayNode current = json.createArrayNode();
    current.add(item("saved", "Saved", "2026-10-01T00:00:00Z"));
    current.add(item("stale", "Unread", "2026-11-18T00:00:00Z"));
    current.add(item("old-archived", "Archived", "2026-10-01T00:00:00Z"));
    current.add(item("read", "Archived", "2026-11-22T00:00:00Z"));
    List<ObjectNode> incoming = new ArrayList<>(List.of(item("fresh", "Unread", "2026-11-23T08:00:00Z"), item("saved", "Unread", "2026-10-01T00:00:00Z"), item("fresh", "Unread", "2026-11-23T08:00:00Z")));
    ArrayNode merged = service.mergeInbox(current, incoming, now);
    List<String> ids = new ArrayList<>(); merged.forEach(record -> ids.add(record.path("id").asText() + ":" + record.path("status").asText()));
    assertThat(ids).containsExactly("fresh:Unread", "saved:Saved", "stale:Archived", "read:Archived");
  }

  @Test
  void itemsFromFeedKeepTheNewestTwentyLabelledWithTheSubscription() {
    ObjectNode subscription = json.createObjectNode().put("id", "s").put("title", "LWN").put("category", "Systems");
    subscription.putObject("values").put("feedUrl", "https://lwn.net/headlines/rss");
    List<Map<String, String>> items = new ArrayList<>();
    for (int day = 1; day <= 25; day++) items.add(Map.of("title", "Item " + day, "externalId", "e" + day, "publishedAt", String.format("2026-11-%02dT00:00:00Z", day), "summary", "<p>Hello <b>world</b></p>"));
    List<ObjectNode> records = service.itemsFromFeed(subscription, items, "2026-11-25T06:00:00Z");
    assertThat(records).hasSize(20);
    assertThat(records.get(0).path("title").asText()).isEqualTo("Item 25");
    assertThat(records.get(0).path("values").path("summary").asText()).isEqualTo("Hello world");
    assertThat(records.get(0).path("values").path("source").asText()).isEqualTo("LWN");
    assertThat(records.get(0).path("values").path("topic").asText()).isEqualTo("Systems");
    assertThat(records.get(0).path("id").asText()).matches("record-[0-9a-f]{8}");
  }

  @Test
  void syncsDueFeedsWritesTheInboxAndRecordsPerFeedStatus() throws Exception {
    when(store.delegated(any())).thenReturn(scoped);
    ObjectNode subscriptions = json.createObjectNode();
    ArrayNode records = subscriptions.putArray("records");
    ObjectNode ok = records.addObject().put("id", "ok").put("title", "OK feed").put("status", "Active").put("category", "Tech");
    ok.putObject("values").put("feedUrl", "https://ok.example/feed").put("lastSyncAt", "2026-11-23T05:10:00Z");
    ObjectNode broken = records.addObject().put("id", "broken").put("title", "Broken").put("status", "Active").put("category", "Tech");
    broken.putObject("values").put("feedUrl", "https://broken.example/feed");
    records.addObject().put("id", "paused").put("title", "Paused").put("status", "Paused").putObject("values").put("feedUrl", "https://paused.example/feed");
    ObjectNode inbox = json.createObjectNode().put("version", 1); inbox.putArray("records");
    when(scoped.get("personal", FeedAutoSyncService.NAMESPACE, FeedAutoSyncService.SUBSCRIPTIONS)).thenReturn(state(FeedAutoSyncService.SUBSCRIPTIONS, 4, subscriptions));
    when(scoped.get("personal", FeedAutoSyncService.NAMESPACE, FeedAutoSyncService.INBOX)).thenReturn(state(FeedAutoSyncService.INBOX, 9, inbox));
    when(remote.feeds("RSS", "https://ok.example/feed")).thenReturn(List.of(Map.of("title", "News", "externalId", "n1", "publishedAt", "2026-11-24T05:00:00Z", "url", "https://ok.example/1")));
    when(remote.feeds("RSS", "https://broken.example/feed")).thenThrow(new IllegalStateException("REMOTE_HTTP_404"));

    // Synced today after 06:00 Berlin already: nothing to do.
    assertThat(service.syncIfDue(1, Instant.parse("2026-11-23T09:00:00Z"))).isFalse();
    verify(scoped, never()).put(anyString(), anyString(), anyString(), anyLong(), anyString(), anyInt(), anyString());

    // Next morning it runs.
    assertThat(service.syncIfDue(1, Instant.parse("2026-11-24T06:00:00Z"))).isTrue();
    ArgumentCaptor<String> inboxDoc = ArgumentCaptor.forClass(String.class);
    verify(scoped).put(eq("personal"), eq(FeedAutoSyncService.NAMESPACE), eq(FeedAutoSyncService.INBOX), eq(9L), eq(FeedAutoSyncService.SCHEMA), eq(1), inboxDoc.capture());
    JsonNode written = json.readTree(inboxDoc.getValue());
    assertThat(written.path("records")).hasSize(1);
    assertThat(written.path("records").get(0).path("values").path("source").asText()).isEqualTo("OK feed");
    ArgumentCaptor<String> subsDoc = ArgumentCaptor.forClass(String.class);
    verify(scoped).put(eq("personal"), eq(FeedAutoSyncService.NAMESPACE), eq(FeedAutoSyncService.SUBSCRIPTIONS), eq(4L), eq(FeedAutoSyncService.SCHEMA), eq(1), subsDoc.capture());
    JsonNode subs = json.readTree(subsDoc.getValue()).path("records");
    assertThat(subs.get(0).path("values").path("lastCount").asText()).isEqualTo("1");
    assertThat(subs.get(1).path("values").path("lastError").asText()).isEqualTo("REMOTE_HTTP_404");
    assertThat(subs.get(2).path("values").has("lastSyncAt")).isFalse();
  }

  @Test
  void keepsSlowFeedItemsUnreadForTenDays() {
    long now = Instant.parse("2026-11-24T06:00:00Z").toEpochMilli();
    ArrayNode current = json.createArrayNode();
    ObjectNode slow = item("slow", "Unread", "2026-11-19T06:00:00Z"); ((ObjectNode) slow.get("values")).put("velocity", "slow"); current.add(slow);
    current.add(item("fast", "Unread", "2026-11-19T06:00:00Z"));
    ArrayNode merged = service.mergeInbox(current, List.of(), now);
    assertThat(merged.get(0).path("status").asText()).isEqualTo("Unread");
    assertThat(merged.get(1).path("status").asText()).isEqualTo("Archived");
  }

  @Test
  void readsEnabledWatchlistsFromTheWorkspaceToolRecord() throws Exception {
    var value = new com.fasterxml.jackson.databind.ObjectMapper().readTree("{\"version\":1,\"data\":{\"items\":["
        + "{\"name\":\"Stack\",\"terms\":[\"Keycloak\"],\"exclude\":[],\"enabled\":true},"
        + "{\"name\":\"Paused\",\"terms\":[\"Caddy\"],\"exclude\":[],\"enabled\":false}]}}");
    when(scoped.get("personal", FeedAutoSyncService.WATCHLISTS, "records"))
        .thenReturn(new PluginStateStore.StateRecord("records", "workspace-tool", 1, 1, value, false, "", ""));
    var watchlists = FeedAutoSyncService.watchlists(scoped);
    assertThat(watchlists).extracting(WatchTerms::name).containsExactly("Stack");
    assertThat(watchlists.get(0).match("Keycloak 30 released")).isEqualTo("Keycloak");
  }
}
