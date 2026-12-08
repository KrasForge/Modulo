package com.modulo.state;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class FeedTriageTest {
  private final ObjectMapper json = new ObjectMapper();
  private final FeedTriage triage = new FeedTriage(ZoneId.of("Europe/Berlin"));
  private final Instant now = Instant.parse("2026-11-24T06:00:00Z");

  private ObjectNode item(ArrayNode records, String id, String source, String title, String summary, String publishedAt, String status) {
    ObjectNode record = records.addObject().put("id", id).put("title", title).put("status", status).put("favorite", false);
    record.putObject("values").put("source", source).put("summary", summary).put("publishedAt", publishedAt).put("externalId", id);
    return record;
  }
  private ObjectNode item(ArrayNode records, String id, String source, String title, String summary, String publishedAt) {
    return item(records, id, source, title, summary, publishedAt, "Unread");
  }
  private JsonNode find(FeedTriage.Result result, String id) {
    for (JsonNode record : result.records()) if (record.path("id").asText().equals(id)) return record;
    throw new AssertionError(id);
  }
  /** Background items so that one feed counts as fast (about 14 a week) and lowercase words are known. */
  private void fastFeed(ArrayNode records, String source, int count) {
    for (int index = 0; index < count; index++)
      item(records, source + "-" + index, source, "Report number " + index + " on the economy", "the weekly report on markets and trade", Instant.parse("2026-11-23T20:00:00Z").minusSeconds(index * 43_200L).toString(), "Archived");
  }

  @Test
  void clustersOneEventAcrossFeedsByTheNamesTheyShare() {
    ArrayNode records = json.createArrayNode();
    item(records, "a", "Verfassungsblog", "Repairing a Genocide", "The ICJ ruled in Gambia v. Myanmar that the Rohingya were victims of genocide.", "2026-11-23T08:00:00Z");
    item(records, "b", "Just Security", "Gambia v. Myanmar: A Landmark Judgment", "The ICJ judgment in the case brought by Gambia unsettles the law.", "2026-11-23T10:00:00Z");
    item(records, "c", "The Diplomat", "How ASEAN Responded to the ICJ’s Myanmar Genocide Ruling", "ASEAN members reacted to the ICJ and Myanmar ruling.", "2026-11-23T12:00:00Z");
    // Shares a common name only ("Russia"), and another feed's item about something else entirely.
    item(records, "d", "Foreign Affairs", "It’s Time to Settle With Russia", "Russia and the West are at a crossroads.", "2026-11-23T09:00:00Z");
    item(records, "e", "Carbon Brief", "COP31: Key outcomes agreed in Antalya", "Negotiators in Antalya agreed a text at COP31.", "2026-11-23T09:30:00Z");
    // Same names, but from the same feed: not a cross-feed event.
    item(records, "f", "Just Security", "More on Gambia v. Myanmar", "The ICJ and Gambia, again.", "2026-11-23T11:00:00Z");

    FeedTriage.Result result = triage.triage(records, List.of(), Map.of(), now);

    assertThat(result.clusters()).isEqualTo(1);
    for (String id : List.of("a", "b", "c", "f")) {
      assertThat(find(result, id).path("values").path("clusterId").asText()).isEqualTo("a");
      assertThat(find(result, id).path("values").path("clusterSources").asText()).isEqualTo("3");
      assertThat(find(result, id).path("values").path("tier").asText()).isEqualTo("1");
    }
    assertThat(find(result, "d").path("values").has("clusterId")).isFalse();
    assertThat(find(result, "e").path("values").has("clusterId")).isFalse();
  }

  @Test
  void archivesLowSignalItemsOnceAndLeavesRestoredItemsAlone() {
    ArrayNode records = json.createArrayNode();
    item(records, "pod", "Global Trade", "GT Podcast – Episode 21 – Dallas, Oregon", "Listen now.", "2026-11-23T08:00:00Z");
    item(records, "job", "CFR", "How I Got My Career in Foreign Policy: Michelle Nunn", "An interview.", "2026-11-23T08:00:00Z");
    item(records, "real", "CFR", "Prabowo Tightens His Grip", "Indonesia's economy and politics.", "2026-11-23T08:00:00Z");

    FeedTriage.Result result = triage.triage(records, List.of(), Map.of(), now);
    assertThat(result.archived()).isEqualTo(2);
    assertThat(find(result, "pod").path("status").asText()).isEqualTo("Archived");
    assertThat(find(result, "pod").path("values").path("triageReason").asText()).isEqualTo("Podcast or video");
    assertThat(find(result, "job").path("values").path("triageReason").asText()).isEqualTo("Hiring or career post");
    assertThat(find(result, "real").path("status").asText()).isEqualTo("Unread");

    // Restored by hand: stays unread on the next pass, and an unchanged inbox is not rewritten.
    ((ObjectNode) result.records().get(0)).put("status", "Unread");
    FeedTriage.Result again = triage.triage(result.records(), List.of(), Map.of(), now.plusSeconds(900));
    assertThat(find(again, "pod").path("status").asText()).isEqualTo("Unread");
    FeedTriage.Result third = triage.triage(again.records(), List.of(), Map.of(), now.plusSeconds(1800));
    assertThat(third.changed()).isFalse();
  }

  @Test
  void slowFeedsAndResearchMatchesGoOnTheRadarAndFastFeedsAreCappedIntoTheDigest() {
    ArrayNode records = json.createArrayNode();
    fastFeed(records, "Jungle World", 28);
    for (int index = 0; index < 6; index++)
      item(records, "jw" + index, "Jungle World", "Kommentar zur Lage " + index, "eine Kolumne", Instant.parse("2026-11-24T05:00:00Z").minusSeconds(index * 600L).toString());
    item(records, "essay", "Construction Physics", "Why it is so hard to build", "A long essay on construction costs.", "2026-11-23T15:00:00Z");
    item(records, "research", "Nature Materials", "Solid-state battery electrolytes improve", "New sulfide electrolyte results.", "2026-11-23T15:00:00Z");
    fastFeed(records, "Nature Materials", 28);

    FeedTriage.Result result = triage.triage(records, List.of("solid-state battery"), Map.of(), now);

    assertThat(result.velocity().get("Jungle World")).isGreaterThanOrEqualTo(FeedTriage.FAST_PER_WEEK);
    assertThat(find(result, "essay").path("values").path("tier").asText()).isEqualTo("1");
    assertThat(find(result, "essay").path("values").path("triageReason").asText()).isEqualTo("Slow feed");
    assertThat(find(result, "research").path("values").path("tier").asText()).isEqualTo("1");
    assertThat(find(result, "research").path("values").path("triageReason").asText()).isEqualTo("Matches solid-state battery");
    long headlines = 0, digest = 0;
    for (int index = 0; index < 6; index++) {
      JsonNode values = find(result, "jw" + index).path("values");
      assertThat(values.path("tier").asText()).isEqualTo("2");
      if (values.path("digest").asText().equals("true")) digest++; else headlines++;
    }
    assertThat(headlines).isEqualTo(FeedTriage.FAST_FEED_PER_DAY);
    assertThat(digest).isEqualTo(3);
  }

  @Test
  void capsTheDigestPerDayAndArchivesTheOverflow() {
    ArrayNode records = json.createArrayNode();
    for (int feed = 0; feed < 16; feed++) {
      String source = "fast feed " + feed;
      fastFeed(records, source, 28);
      for (int index = 0; index < 10; index++)
        item(records, "f" + feed + "-" + index, source, "notes on markets and trade, part " + feed + "-" + index, "the weekly report on markets and trade",
          Instant.parse("2026-11-24T05:00:00Z").minusSeconds(feed * 60L + index * 600L).toString());
    }
    FeedTriage.Result result = triage.triage(records, List.of(), Map.of(), now);
    assertThat(result.headlines()).isEqualTo(FeedTriage.HEADLINES_PER_DAY);
    assertThat(result.digest()).isEqualTo(FeedTriage.DIGEST_PER_DAY);
    assertThat(result.archived()).isEqualTo(160 - FeedTriage.HEADLINES_PER_DAY - FeedTriage.DIGEST_PER_DAY);
    long overflow = 0;
    for (JsonNode record : result.records()) {
      if (!record.path("values").path("triageReason").asText().startsWith("Past " + FeedTriage.DIGEST_PER_DAY + " digest")) continue;
      overflow++;
      assertThat(record.path("status").asText()).isEqualTo("Archived");
      assertThat(record.path("values").path("tier").asText()).isEqualTo("3");
    }
    assertThat(overflow).isEqualTo(result.archived());
    // A second run is stable: the archived overflow stays archived and the digest stays full.
    FeedTriage.Result again = triage.triage(result.records(), List.of(), Map.of(), now);
    assertThat(again.digest()).isEqualTo(FeedTriage.DIGEST_PER_DAY);
    assertThat(again.archived()).isZero();
  }

  @Test
  void capsTheRadarPerDay() {
    ArrayNode records = json.createArrayNode();
    for (int index = 0; index < 25; index++)
      item(records, "s" + index, "Slow feed " + index, "Essay " + index, "an essay", "2026-11-23T1" + (index % 10) + ":00:00Z");
    FeedTriage.Result result = triage.triage(records, List.of(), Map.of(), now);
    assertThat(result.radar()).isEqualTo(FeedTriage.RADAR_PER_DAY);
    assertThat(result.headlines()).isEqualTo(5);
  }

  @Test
  void respectsAVelocityOverride() {
    ArrayNode records = json.createArrayNode();
    fastFeed(records, "Marginal Revolution", 28);
    item(records, "mr", "Marginal Revolution", "The Great Enrichment", "a review", "2026-11-23T15:00:00Z");
    FeedTriage.Result result = triage.triage(records, List.of(), Map.of("Marginal Revolution", "slow"), now);
    assertThat(find(result, "mr").path("values").path("tier").asText()).isEqualTo("1");
  }

  @Test
  void matchesFocusTermsAsPhrasesOrDistinctiveWords() {
    assertThat(FeedTriage.focusMatch("New results on solid-state battery cells", List.of("solid-state battery"))).isEqualTo("solid-state battery");
    assertThat(FeedTriage.focusMatch("Rust in the Linux kernel scheduler", List.of("Linux kernel scheduler latency"))).isNotNull();
    assertThat(FeedTriage.focusMatch("A kernel of truth", List.of("Linux kernel scheduler latency"))).isNull();
  }

  @Test
  void rescuesSlowFeedEssaysExpiredOnArrivalButNeverItemsArchivedByHand() {
    ArrayNode records = json.createArrayNode();
    ObjectNode essay = item(records, "wip", "Works in Progress", "The edge of biotech hedge funds", "An essay.", "2026-11-19T08:00:00Z", "Archived");
    ((ObjectNode) essay.get("values")).put("autoArchivedAt", "2026-11-23T06:00:00Z").put("syncedAt", "2026-11-10T06:00:00Z");
    ObjectNode byHand = item(records, "hand", "Works in Progress", "An older essay", "An essay.", "2026-11-20T08:00:00Z", "Archived");
    ((ObjectNode) byHand.get("values")).put("syncedAt", "2026-11-20T09:00:00Z");
    ObjectNode tooOld = item(records, "old", "Works in Progress", "A much older essay", "An essay.", "2026-11-10T08:00:00Z", "Archived");
    ((ObjectNode) tooOld.get("values")).put("autoArchivedAt", "2026-11-13T06:00:00Z");

    FeedTriage.Result result = triage.triage(records, List.of(), Map.of(), now);

    assertThat(find(result, "wip").path("status").asText()).isEqualTo("Unread");
    assertThat(find(result, "wip").path("values").path("tier").asText()).isEqualTo("1");
    assertThat(find(result, "wip").path("values").path("velocity").asText()).isEqualTo("slow");
    assertThat(find(result, "hand").path("status").asText()).isEqualTo("Archived");
    assertThat(find(result, "old").path("status").asText()).isEqualTo("Archived");
  }

  /** The same cases run against the page's watchMatch.ts. */
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.CsvSource(delimiter = '|', value = {
      "Vite|An invite to the event|false", "Vite|Vite 9 is out|true", "CVE|See CVE-2026-1234|true", "FPGA|Cheap FPGAs|true",
      "React|Traders continued to react to warnings|false", "React|Why React’s compiler matters|true", "react|REACT and React|true",
      "SPICE|A spice blend, Spice Girls|false", "SPICE|SPICE models|true", "Node.js|Nodexjs|false", "Node.js|Node.js 26|true",
      "security advisory|New Security  Advisory published|true", "Gewerbe|Die Gewerbesteuer steigt|false", "Gewerbe*|Die Gewerbesteuer steigt|true",
      "§ 147 AO|nach § 147 AO aufbewahren|true", "*|anything|false" })
  void watchlistKeywordsMatchWholeWords(String term, String text, boolean expected) {
    assertThat(new WatchTerms("w", List.of(term), List.of()).match(text) != null).isEqualTo(expected);
  }

  @Test
  void watchlistMatchesReachTheRadarUnlessExcluded() {
    ArrayNode records = json.createArrayNode();
    fastFeed(records, "Wire", 20);
    item(records, "hit", "Wire", "Database news", "word ".repeat(60) + "PostgreSQL fixes a bug", "2026-11-24T05:00:00Z");
    item(records, "excluded", "Wire", "PostgreSQL blend", "a sponsor message", "2026-11-24T05:00:00Z");
    FeedTriage.Result result = triage.triage(records, List.of(), List.of(new WatchTerms("Stack", List.of("PostgreSQL"), List.of("sponsor"))), Map.of(), now);
    assertThat(find(result, "hit").path("values").path("tier").asText()).isEqualTo("1");
    assertThat(find(result, "hit").path("values").path("triageReason").asText()).isEqualTo("Matches Stack: PostgreSQL");
    assertThat(find(result, "excluded").path("values").path("tier").asText()).isEqualTo("2");
  }
}
