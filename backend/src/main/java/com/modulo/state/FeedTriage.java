package com.modulo.state;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.text.Normalizer;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pre-triage of the feed reading inbox, so the Daily Briefing opens on a short radar instead of every
 * unread item. Pure: records in, records out. Each unread feed item gets {@code values.tier}:
 * <ul>
 *   <li><b>3, auto-archive</b> — podcast/video announcements, transcripts, hiring and event posts, stubs.
 *       Archived once, on the item's first triage; an item restored by hand is not archived again.</li>
 *   <li><b>1, radar</b> (at most {@link #RADAR_PER_DAY} a day) — slow-feed essays, events covered by several
 *       feeds, and items matching active Deep Research / Decision Support work or watchlists.</li>
 *   <li><b>2, headlines</b> (about {@link #HEADLINES_PER_DAY} a day) — the rest; a fast feed keeps its
 *       {@link #FAST_FEED_PER_DAY} best items a day as headlines and the others go to the digest
 *       ({@code values.digest = "true"}), at most {@link #DIGEST_PER_DAY} a day; the lowest-scored overflow
 *       past that is auto-archived like tier 3.</li>
 * </ul>
 * Items about one event from different feeds within 48 hours share {@code values.clusterId} (the earliest
 * item's id) and {@code values.clusterSources}; the briefing shows them as one card.
 */
public final class FeedTriage {
  static final int RADAR_PER_DAY = 20;
  static final int HEADLINES_PER_DAY = 40;
  static final int FAST_FEED_PER_DAY = 3;
  static final int DIGEST_PER_DAY = 100;
  static final double SLOW_PER_WEEK = 3.5;
  /** Slow-feed essays stay unread this long (fast items: 72 hours), counted from publication. */
  static final long SLOW_UNREAD_MAX_MS = 10L * 86_400_000;
  static final double FAST_PER_WEEK = 7;
  static final long CLUSTER_WINDOW_MS = 48L * 3_600_000;
  static final long VELOCITY_WINDOW_MS = 14L * 86_400_000;
  static final int MAX_CLUSTER = 8;
  /** A name shared by more items than this is a topic ("Ukraine"), not an event. */
  static final int MAX_NAME_FREQUENCY = 8;
  static final String VERSION = "1";

  private static final Pattern LOW_SIGNAL = Pattern.compile(
      "(?<![\\p{L}\\p{N}])(podcast|episode\\s*\\d+|ep\\.?\\s*\\d+|transcript:|livestream|live stream|webinar|\\[video\\]|\\[podcast\\]|watch:|listen:"
      + "|we'?re hiring|job opening|vacanc(y|ies)|stellenanzeige|wir suchen|how i got my career|careers? (at|in) "
      + "|apply now|register now|registration (is )?open|save the date|call for (papers|proposals|applications)|sponsored|giveaway)(?![\\p{L}\\p{N}])",
      Pattern.CASE_INSENSITIVE);
  private static final Set<String> STOP = Set.of((
      "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its just more most new not of on or our out over said says she so than that the their them then there these they this to up was we were what when where which who will with would you your about after also amid against all any back before being between both during each even first get gets got here him like make many may much must now off once only other own same should since some still such take through too under until us very via way well while why year years "
      + "der die das und ist nicht mit von den dem des ein eine einer eines zu im auf für als auch es sich wie bei aus nach vor über um durch wird werden sind hat haben le la les et en du un une pour dans est que qui sur par au aux ce cette ses son sa plus").split(" "));
  private static final Set<String> CALENDAR = Set.of((
      "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec "
      + "monday tuesday wednesday thursday friday saturday sunday today tomorrow yesterday weekly daily edition newsletter links assorted release update updates best guide reading list").split(" "));
  /** Names so common in news that sharing them says nothing about sharing an event. */
  private static final Set<String> COMMON_NAMES = Set.of((
      "america american americans congress senate house white washington united states nation nations china chinese europe european russia russian "
      + "ukraine ukrainian germany german britain british india indian japan trump biden africa african asia asian").split(" "));
  private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}][\\p{L}\\p{N}-]*");
  private static final Pattern CAPITALISED = Pattern.compile("(?<![\\p{L}\\p{N}’'])(\\p{Lu}[\\p{L}\\p{N}-]*[\\p{L}\\p{N}])");
  private static final Pattern LOWERCASE = Pattern.compile("(?<![\\p{L}\\p{N}’'])(\\p{Ll}[\\p{L}\\p{N}-]*)");

  private final JsonNodeFactory nodes = JsonNodeFactory.instance;
  private final ZoneId zone;

  public FeedTriage(ZoneId zone) { this.zone = zone; }

  /** What the pass changed: the new inbox records and the feeds' measured velocity (items per week by source). */
  public record Result(ArrayNode records, Map<String, Double> velocity, int archived, int radar, int headlines, int digest, int clusters, boolean changed) {}

  private static final class Item {
    final ObjectNode record; final ObjectNode values; final String source; final long time; final Set<String> titleWords; final Set<String> names;
    boolean slow; boolean fast; int clusterSources = 1; String clusterId; String focus; double score; int tier; boolean digest; boolean overflow; String reason;
    Item(ObjectNode record, long time, Set<String> titleWords, Set<String> names) {
      this.record = record; this.values = (ObjectNode) record.get("values"); this.source = values.path("source").asText(""); this.time = time;
      this.titleWords = titleWords; this.names = names;
    }
  }

  public Result triage(JsonNode inbox, List<String> focusTerms, Map<String, String> velocityOverrides, Instant now) {
    return triage(inbox, focusTerms, List.of(), velocityOverrides, now);
  }

  Result triage(JsonNode inbox, List<String> focusTerms, List<WatchTerms> watchlists, Map<String, String> velocityOverrides, Instant now) {
    ArrayNode records = nodes.arrayNode();
    inbox.forEach(record -> records.add(record.deepCopy()));
    String before = records.toString();
    long nowMs = now.toEpochMilli();

    // Feed velocity: items per week over the last 14 days (the inbox keeps archived items that long).
    // Divided by how long the feed has been watched: since its first sync, or the whole window when unknown.
    Map<String, Long> oldest = new HashMap<>(); Map<String, Long> firstSynced = new HashMap<>(); Map<String, Integer> counts = new HashMap<>();
    for (JsonNode record : records) {
      String source = record.path("values").path("source").asText("");
      if (source.isBlank()) continue;
      Instant synced = FeedAutoSyncService.instant(record.path("values").path("syncedAt").asText(""));
      firstSynced.merge(source, synced == null ? 0L : synced.toEpochMilli(), Math::min);
      long time = time(record);
      if (time <= 0 || time < nowMs - VELOCITY_WINDOW_MS || time > nowMs + 86_400_000) continue;
      counts.merge(source, 1, Integer::sum); oldest.merge(source, time, Math::min);
    }
    Map<String, Double> velocity = new HashMap<>();
    counts.forEach((source, count) -> {
      long since = firstSynced.getOrDefault(source, 0L);
      double watched = since <= 0 ? 14 : (nowMs - Math.min(since, oldest.get(source))) / 86_400_000.0;
      double days = Math.max(1, Math.min(14, watched));
      velocity.put(source, Math.round(count / days * 7 * 10) / 10.0);
    });

    // Lowercase words across all items: a word never written lowercase is a name (Putin, ICJ, COP31).
    Set<String> lowercase = new HashSet<>();
    for (JsonNode record : records) {
      Matcher matcher = LOWERCASE.matcher(plain(record.path("title").asText("") + " " + record.path("values").path("summary").asText("")));
      while (matcher.find()) lowercase.add(stem(normalize(matcher.group(1))));
    }

    List<Item> unread = new ArrayList<>();
    int archived = 0;
    for (JsonNode node : records) {
      if (!(node instanceof ObjectNode record) || !(record.get("values") instanceof ObjectNode values)) continue;
      // Rescue: a slow feed's essay published days before its first sync was expired on arrival.
      // Only items the inbox archived by age and triage has never seen; never anything archived by hand.
      if ("Archived".equals(record.path("status").asText()) && values.has("autoArchivedAt") && !values.has("triagedAt") && !values.has("tier")) {
        String source = values.path("source").asText("");
        String override = velocityOverrides.getOrDefault(source, "");
        double perWeek = velocity.getOrDefault(source, 0.0);
        boolean slow = "slow".equals(override) || (override.isBlank() && perWeek > 0 && perWeek <= SLOW_PER_WEEK);
        long time = time(record);
        if (slow && time > 0 && time >= nowMs - SLOW_UNREAD_MAX_MS) { record.put("status", "Unread"); values.remove("autoArchivedAt"); values.put("rescuedAt", now.toString()); }
      }
      if (!"Unread".equals(record.path("status").asText())) continue;
      String title = record.path("title").asText("");
      String lead = lead(values.path("summary").asText(""));
      boolean firstTriage = !values.has("triagedAt");
      if (firstTriage && lowSignal(title, lead)) {
        record.put("status", "Archived");
        values.put("tier", "3"); values.put("triageReason", reasonFor(title, lead));
        values.put("autoArchivedAt", now.toString()); values.put("triagedAt", now.toString()); values.put("triageVersion", VERSION);
        archived++;
        continue;
      }
      Set<String> titleWords = new HashSet<>(); for (String word : words(title)) if (!CALENDAR.contains(word) && !word.chars().allMatch(Character::isDigit)) titleWords.add(word);
      Set<String> names = new HashSet<>(titleWords);
      Matcher capital = CAPITALISED.matcher(plain(lead));
      while (capital.find()) { String word = stem(normalize(capital.group(1))); if (word.length() > 2 && !STOP.contains(word) && !CALENDAR.contains(word)) names.add(word); }
      Item item = new Item(record, time(record), titleWords, names);
      double perWeek = velocity.getOrDefault(item.source, 0.0);
      String override = velocityOverrides.getOrDefault(item.source, "");
      item.slow = "slow".equals(override) || (override.isBlank() && perWeek > 0 && perWeek <= SLOW_PER_WEEK);
      item.fast = "fast".equals(override) || (override.isBlank() && perWeek >= FAST_PER_WEEK);
      item.focus = watchMatch(title, values.path("summary").asText(""), watchlists);
      if (item.focus == null) item.focus = focusMatch(title + " " + lead, focusTerms);
      unread.add(item);
    }

    // Event clusters: different feeds, within 48 hours, sharing two rare names, one of them in a title.
    Map<String, Integer> frequency = new HashMap<>();
    for (Item item : unread) for (String name : item.names) frequency.merge(name, 1, Integer::sum);
    int[] parent = new int[unread.size()]; int[] size = new int[unread.size()];
    for (int index = 0; index < parent.length; index++) { parent[index] = index; size[index] = 1; }
    for (int i = 0; i < unread.size(); i++) for (int j = i + 1; j < unread.size(); j++) {
      Item a = unread.get(i), b = unread.get(j);
      if (a.source.equals(b.source) || a.time <= 0 || b.time <= 0 || Math.abs(a.time - b.time) > CLUSTER_WINDOW_MS) continue;
      Set<String> shared = new HashSet<>();
      boolean inTitle = false, inBothTitles = false;
      for (String name : a.names) {
        if (!b.names.contains(name) || lowercase.contains(name) || COMMON_NAMES.contains(name) || frequency.getOrDefault(name, 0) > MAX_NAME_FREQUENCY) continue;
        if (shared.stream().anyMatch(other -> variant(other, name))) continue;
        shared.add(name);
        inTitle |= a.titleWords.contains(name) || b.titleWords.contains(name);
        inBothTitles |= a.titleWords.contains(name) && b.titleWords.contains(name);
      }
      // Two shared names are enough when one headlines both items; otherwise it takes three.
      if (!inTitle || shared.size() < (inBothTitles ? 2 : 3)) continue;
      int rootA = find(parent, i), rootB = find(parent, j);
      if (rootA == rootB || size[rootA] + size[rootB] > MAX_CLUSTER) continue;
      parent[rootB] = rootA; size[rootA] += size[rootB];
    }
    Map<Integer, List<Item>> groups = new LinkedHashMap<>();
    for (int index = 0; index < unread.size(); index++) groups.computeIfAbsent(find(parent, index), key -> new ArrayList<>()).add(unread.get(index));
    int clusters = 0;
    for (List<Item> group : groups.values()) {
      Set<String> sources = new HashSet<>(); for (Item item : group) sources.add(item.source);
      if (group.size() < 2 || sources.size() < 2) continue;
      clusters++;
      Item first = group.stream().min(Comparator.comparingLong((Item item) -> item.time).thenComparing(item -> item.record.path("id").asText())).orElseThrow();
      for (Item item : group) { item.clusterId = first.record.path("id").asText(); item.clusterSources = sources.size(); }
    }

    // Score, then tier with daily caps (by the item's day in the configured zone).
    for (Item item : unread) {
      double ageDays = item.time > 0 ? Math.max(0, (nowMs - item.time) / 86_400_000.0) : 3;
      item.score = (item.focus != null ? 4 : 0) + 2 * (item.clusterSources - 1) + (item.slow ? 3 : 0) - (item.fast ? 1 : 0) - Math.min(3, ageDays);
    }
    unread.sort(Comparator.comparingDouble((Item item) -> -item.score).thenComparingLong(item -> -item.time));
    Map<LocalDate, Integer> radar = new HashMap<>(), headlines = new HashMap<>(), digests = new HashMap<>();
    Map<String, Integer> perFeed = new HashMap<>();
    int radarCount = 0, headlineCount = 0, digestCount = 0;
    for (Item item : unread) {
      LocalDate day = item.time > 0 ? Instant.ofEpochMilli(item.time).atZone(zone).toLocalDate() : now.atZone(zone).toLocalDate();
      boolean candidate = item.slow || item.clusterSources > 1 || item.focus != null;
      if (candidate && radar.getOrDefault(day, 0) < RADAR_PER_DAY) {
        radar.merge(day, 1, Integer::sum); item.tier = 1; radarCount++;
        item.reason = item.focus != null ? "Matches " + item.focus : item.clusterSources > 1 ? item.clusterSources + " sources" : "Slow feed";
        continue;
      }
      item.tier = 2;
      String feedDay = item.source + "|" + day;
      boolean overFeed = item.fast && perFeed.getOrDefault(feedDay, 0) >= FAST_FEED_PER_DAY;
      boolean overDay = headlines.getOrDefault(day, 0) >= HEADLINES_PER_DAY;
      if ((overFeed || overDay) && digests.getOrDefault(day, 0) >= DIGEST_PER_DAY) {
        // The day's digest is full: archive the lowest-scored rest. Feeds → Archived keeps it, restorable.
        item.overflow = true; item.tier = 3; item.reason = "Past " + DIGEST_PER_DAY + " digest items today";
        ObjectNode values = item.values; item.record.put("status", "Archived");
        values.put("tier", "3"); values.put("digest", ""); values.put("triageReason", item.reason);
        values.put("autoArchivedAt", now.toString()); values.put("triagedAt", now.toString()); values.put("triageVersion", VERSION);
        archived++;
        continue;
      }
      if (overFeed || overDay) { digests.merge(day, 1, Integer::sum); item.digest = true; item.reason = overFeed ? "Fast feed, past " + FAST_FEED_PER_DAY + " today" : "Past " + HEADLINES_PER_DAY + " headlines today"; digestCount++; }
      else { perFeed.merge(feedDay, 1, Integer::sum); headlines.merge(day, 1, Integer::sum); item.reason = item.fast ? "Fast feed" : "Headline"; headlineCount++; }
    }
    for (Item item : unread) if (!item.overflow) write(item, now);

    boolean changed = !records.toString().equals(before);
    return new Result(records, velocity, archived, radarCount, headlineCount, digestCount, clusters, changed);
  }

  /** Writes the triage fields; triagedAt only moves when the triage itself changed, so a re-run is a no-op. */
  private void write(Item item, Instant now) {
    ObjectNode values = item.values;
    Map<String, String> next = new LinkedHashMap<>();
    next.put("tier", String.valueOf(item.tier));
    next.put("digest", item.digest ? "true" : "");
    next.put("triageReason", item.reason == null ? "" : item.reason);
    next.put("clusterId", item.clusterId == null ? "" : item.clusterId);
    next.put("clusterSources", item.clusterSources > 1 ? String.valueOf(item.clusterSources) : "");
    next.put("velocity", item.slow ? "slow" : item.fast ? "fast" : "normal");
    boolean same = values.has("triagedAt") && next.entrySet().stream().allMatch(entry -> values.path(entry.getKey()).asText("").equals(entry.getValue()));
    if (same) return;
    next.forEach((key, value) -> { if (value.isEmpty()) values.remove(key); else values.put(key, value); });
    values.put("triagedAt", now.toString()); values.put("triageVersion", VERSION);
  }

  static boolean lowSignal(String title, String lead) {
    if (title.isBlank() || "Untitled feed item".equals(title)) return true;
    return LOW_SIGNAL.matcher(title).find() || LOW_SIGNAL.matcher(lead.length() > 200 ? lead.substring(0, 200) : lead).find();
  }

  private static String reasonFor(String title, String lead) {
    if (title.isBlank() || "Untitled feed item".equals(title)) return "Empty item";
    Matcher matcher = LOW_SIGNAL.matcher(title);
    if (!matcher.find()) { matcher = LOW_SIGNAL.matcher(lead); if (!matcher.find()) return "Low signal"; }
    String hit = matcher.group(1).toLowerCase(Locale.ROOT);
    if (hit.matches("podcast|episode.*|ep.*|transcript:|livestream|live stream|webinar|\\[video\\]|\\[podcast\\]|watch:|listen:")) return "Podcast or video";
    if (hit.matches(".*hiring|job opening|vacanc.*|stellenanzeige|wir suchen|how i got my career|careers? .*|apply now")) return "Hiring or career post";
    if (hit.matches("register now|registration.*|save the date|call for .*")) return "Event or call";
    return "Promotion";
  }

  /** The first watchlist whose keywords the item mentions, as "name: keyword". */
  static String watchMatch(String title, String summary, List<WatchTerms> watchlists) {
    String text = plain(title) + "\n" + plain(summary);
    for (WatchTerms watch : watchlists) {
      String term = watch.match(text);
      if (term != null) return watch.name() + ": " + term;
    }
    return null;
  }

  /** The first focus term the text matches: a phrase, or two distinctive words of a research title. */
  static String focusMatch(String text, List<String> focusTerms) {
    String haystack = " " + normalize(plain(text)) + " ";
    Set<String> textWords = new HashSet<>(words(text));
    for (String term : focusTerms) {
      String phrase = normalize(term).trim();
      if (phrase.isEmpty()) continue;
      List<String> termWords = new ArrayList<>(); for (String word : words(term)) if (word.length() >= 4) termWords.add(word);
      if (termWords.size() <= 2 ? haystack.contains(" " + phrase + " ") || (termWords.size() == 1 && textWords.contains(termWords.get(0)))
          : termWords.stream().filter(textWords::contains).count() >= 2) return term.length() > 60 ? term.substring(0, 60) + "…" : term;
    }
    return null;
  }

  static List<String> words(String text) {
    List<String> result = new ArrayList<>();
    Matcher matcher = WORD.matcher(normalize(plain(text)));
    while (matcher.find()) { String word = stem(matcher.group()); if (word.length() > 2 && !STOP.contains(word)) result.add(word); }
    return result;
  }
  private static boolean variant(String a, String b) { return a.length() >= 4 && b.length() >= 4 && a.substring(0, 4).equals(b.substring(0, 4)); }
  private static String stem(String word) { String clean = word.replaceAll("[’']s$", ""); return clean.length() > 5 && clean.endsWith("s") ? clean.substring(0, clean.length() - 1) : clean; }
  static String normalize(String text) { return Normalizer.normalize(text, Normalizer.Form.NFKD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT); }
  private static String plain(String text) { return FeedAutoSyncService.plain(decode(text)); }
  private static String decode(String text) {
    Matcher matcher = Pattern.compile("&#(x?)([0-9a-fA-F]+);").matcher(text);
    StringBuilder out = new StringBuilder();
    while (matcher.find()) {
      int point; try { point = Integer.parseInt(matcher.group(2), matcher.group(1).isEmpty() ? 10 : 16); } catch (NumberFormatException e) { point = 32; }
      matcher.appendReplacement(out, Matcher.quoteReplacement(point > 0 && point < 0x110000 ? new String(Character.toChars(point)) : " "));
    }
    matcher.appendTail(out);
    return out.toString().replace("&amp;", "&").replace("&quot;", "\"");
  }
  private static String lead(String summary) {
    String[] parts = plain(summary).split("\\s+");
    return String.join(" ", java.util.Arrays.copyOf(parts, Math.min(parts.length, 50)));
  }
  private static int find(int[] parent, int index) { while (parent[index] != index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; }
  private static long time(JsonNode record) {
    Instant published = FeedAutoSyncService.instant(record.path("values").path("publishedAt").asText(""));
    if (published != null) return published.toEpochMilli();
    Instant synced = FeedAutoSyncService.instant(record.path("values").path("syncedAt").asText(""));
    return synced == null ? 0 : synced.toEpochMilli();
  }
}
