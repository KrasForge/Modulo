package com.modulo.remote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Scholarly lookups for the Knowledge flow: resolve a DOI, arXiv ID or paper URL into a normalized work,
 * follow its references and citing works, search the literature, and check works for retractions,
 * corrections and published versions of preprints. OpenAlex first, Crossref as fallback and for update
 * notices. Requests carry no user identity; an OpenAlex API key can be stored as the "openalexKey"
 * remote credential.
 */
@Service
public class ScholarlyService {
  static final int MAX_CHECK = 25;
  private static final Pattern DOI = Pattern.compile("(10\\.\\d{4,9}/[^\\s?#\"<>]+)", Pattern.CASE_INSENSITIVE);
  private static final Pattern ARXIV = Pattern.compile("(?:arxiv\\.org/(?:abs|pdf)/|arxiv:)?(\\d{4}\\.\\d{4,5})(?:v\\d+)?", Pattern.CASE_INSENSITIVE);
  private static final Pattern OPENALEX = Pattern.compile("(?:openalex\\.org/)?(W\\d{4,12})", Pattern.CASE_INSENSITIVE);
  private static final Map<String, String> HEADERS = Map.of("Accept", "application/json", "User-Agent", "Modulo-Knowledge/1.0");

  private final SafeHttpFetcher http;
  private final RemoteCredentialStore credentials;
  private final String openAlex;
  private final String crossref;
  private final ObjectMapper json = new ObjectMapper();

  @Autowired
  public ScholarlyService(RemoteCredentialStore credentials) {
    this(new SafeHttpFetcher(false), credentials, "https://api.openalex.org", "https://api.crossref.org");
  }

  ScholarlyService(SafeHttpFetcher http, RemoteCredentialStore credentials, String openAlex, String crossref) {
    this.http = http;
    this.credentials = credentials;
    this.openAlex = openAlex;
    this.crossref = crossref;
  }

  // ── Identifiers ──────────────────────────────────────────────────────────

  /** A DOI, arXiv ID (as its DataCite DOI) or OpenAlex ID found in free text or a URL; null when none. */
  static Map<String, String> identify(String input) {
    String text = input == null ? "" : input.trim();
    if (text.isEmpty() || text.length() > 2000) return null;
    Matcher alex = OPENALEX.matcher(text);
    if (text.matches("(?i)(https?://openalex\\.org/)?W\\d{4,12}") && alex.find()) return Map.of("openalex", alex.group(1).toUpperCase(Locale.ROOT));
    Matcher doi = DOI.matcher(java.net.URLDecoder.decode(text, StandardCharsets.UTF_8));
    if (doi.find()) return Map.of("doi", cleanDoi(doi.group(1)));
    Matcher arxiv = ARXIV.matcher(text);
    if ((text.toLowerCase(Locale.ROOT).contains("arxiv") || text.matches("\\d{4}\\.\\d{4,5}(v\\d+)?")) && arxiv.find()) return Map.of("doi", "10.48550/arxiv." + arxiv.group(1));
    return null;
  }

  static String cleanDoi(String doi) {
    String value = doi.trim().replaceAll("[.,;)\\]]+$", "").toLowerCase(Locale.ROOT);
    return value.replaceAll("/(full|abstract|pdf|epdf|html)$", "");
  }

  // ── OpenAlex / Crossref plumbing ─────────────────────────────────────────

  private JsonNode get(String url) {
    SafeHttpFetcher.Response response = http.get(url, HEADERS);
    if (response.status() == 404) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "WORK_NOT_FOUND");
    if (response.status() == 429) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "SCHOLARLY_RATE_LIMITED");
    if (response.status() >= 400) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "SCHOLARLY_HTTP_" + response.status());
    try {
      return json.readTree(response.body());
    } catch (Exception invalid) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "SCHOLARLY_INVALID_JSON");
    }
  }

  private String alex(String path, Map<String, String> query) {
    Map<String, String> params = new TreeMap<>(query);
    String key = credentials.current().get("openalexKey");
    if (key != null && !key.isBlank()) params.put("api_key", key);
    StringBuilder url = new StringBuilder(openAlex).append(path);
    String sep = "?";
    for (Map.Entry<String, String> entry : params.entrySet()) {
      url.append(sep).append(entry.getKey()).append('=').append(URLEncoder.encode(entry.getValue(), StandardCharsets.UTF_8));
      sep = "&";
    }
    return url.toString();
  }

  private static String text(JsonNode node, String field) {
    JsonNode value = node.path(field);
    return value.isTextual() ? value.asText() : "";
  }

  private static String shortId(String url) {
    return url == null ? "" : url.replaceFirst("^https?://openalex\\.org/", "");
  }

  private static String abstractText(JsonNode inverted) {
    if (!inverted.isObject()) return "";
    TreeMap<Integer, String> words = new TreeMap<>();
    inverted.fields().forEachRemaining(entry -> entry.getValue().forEach(position -> words.put(position.asInt(), entry.getKey())));
    String joined = String.join(" ", words.values());
    return joined.length() > 3000 ? joined.substring(0, 3000) + "…" : joined;
  }

  /** OpenAlex work → the shape the app stores as a source. */
  Map<String, Object> fromOpenAlex(JsonNode work) {
    Map<String, Object> out = new LinkedHashMap<>();
    String doi = text(work, "doi").replaceFirst("^https?://doi\\.org/", "").toLowerCase(Locale.ROOT);
    out.put("openalexId", shortId(text(work, "id")));
    out.put("doi", doi);
    out.put("title", text(work, "display_name").isEmpty() ? text(work, "title") : text(work, "display_name"));
    List<String> authors = new ArrayList<>();
    for (JsonNode authorship : work.path("authorships")) {
      if (authors.size() >= 20) break;
      String name = authorship.path("author").path("display_name").asText("");
      if (!name.isBlank()) authors.add(name);
    }
    out.put("authors", authors);
    out.put("year", work.path("publication_year").isInt() ? work.path("publication_year").asInt() : null);
    JsonNode venue = work.path("primary_location").path("source");
    out.put("venue", text(venue, "display_name"));
    out.put("type", text(work, "type"));
    String landing = text(work.path("primary_location"), "landing_page_url");
    out.put("url", !doi.isEmpty() ? "https://doi.org/" + doi : landing);
    out.put("openAccessUrl", text(work.path("best_oa_location"), "pdf_url").isEmpty()
        ? text(work.path("open_access"), "oa_url") : text(work.path("best_oa_location"), "pdf_url"));
    out.put("abstract", abstractText(work.path("abstract_inverted_index")));
    out.put("isRetracted", work.path("is_retracted").asBoolean(false));
    out.put("citedByCount", work.path("cited_by_count").asInt(0));
    out.put("referencesCount", work.path("referenced_works").size());
    boolean preprint = "preprint".equals(text(work, "type")) || doi.startsWith("10.48550/") || "repository".equals(text(venue, "type"));
    out.put("isPreprint", preprint);
    out.put("source", "OpenAlex");
    return out;
  }

  /** Crossref message → the same shape (fallback when OpenAlex lacks the work). */
  Map<String, Object> fromCrossref(JsonNode message) {
    Map<String, Object> out = new LinkedHashMap<>();
    String doi = text(message, "DOI").toLowerCase(Locale.ROOT);
    out.put("openalexId", "");
    out.put("doi", doi);
    out.put("title", message.path("title").path(0).asText(""));
    List<String> authors = new ArrayList<>();
    for (JsonNode author : message.path("author")) {
      if (authors.size() >= 20) break;
      String name = (author.path("given").asText("") + " " + author.path("family").asText("")).trim();
      if (name.isEmpty()) name = author.path("name").asText("");
      if (!name.isBlank()) authors.add(name);
    }
    out.put("authors", authors);
    JsonNode parts = message.path("issued").path("date-parts").path(0).path(0);
    out.put("year", parts.isInt() ? parts.asInt() : null);
    out.put("venue", message.path("container-title").path(0).asText(""));
    out.put("type", text(message, "type"));
    out.put("url", doi.isEmpty() ? text(message, "URL") : "https://doi.org/" + doi);
    out.put("openAccessUrl", "");
    out.put("abstract", text(message, "abstract").replaceAll("<[^>]+>", "").trim());
    out.put("isRetracted", false);
    out.put("citedByCount", message.path("is-referenced-by-count").asInt(0));
    out.put("referencesCount", message.path("reference").size());
    out.put("isPreprint", "posted-content".equals(text(message, "type")));
    String published = message.path("relation").path("is-preprint-of").path(0).path("id").asText("");
    if (!published.isEmpty()) out.put("publishedDoi", published.toLowerCase(Locale.ROOT));
    out.put("source", "Crossref");
    return out;
  }

  // ── Public operations ────────────────────────────────────────────────────

  /** Resolve an identifier or paper URL to one work. */
  public Map<String, Object> work(String input) {
    Map<String, String> id = identify(input);
    if (id == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "IDENTIFIER_NOT_RECOGNIZED");
    if (id.containsKey("openalex")) return fromOpenAlex(get(alex("/works/" + id.get("openalex"), Map.of())));
    String doi = id.get("doi");
    try {
      Map<String, Object> work = fromOpenAlex(get(alex("/works/doi:" + doi, Map.of())));
      // An arXiv preprint that OpenAlex merged into its published version comes back under the published DOI.
      String found = String.valueOf(work.get("doi"));
      if (doi.startsWith("10.48550/") && !found.isEmpty() && !found.startsWith("10.48550/") && !found.equals(doi)) {
        work.put("publishedDoi", found);
        work.put("isPreprint", true);
      }
      return work;
    } catch (ResponseStatusException openAlexMissing) {
      if (doi.startsWith("10.48550/")) throw openAlexMissing;
      return fromCrossref(get(crossref + "/works/" + URLEncoder.encode(doi, StandardCharsets.UTF_8).replace("%2F", "/")).path("message"));
    }
  }

  private Map<String, Object> page(JsonNode result, int page) {
    List<Map<String, Object>> works = new ArrayList<>();
    for (JsonNode work : result.path("results")) works.add(fromOpenAlex(work));
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("count", result.path("meta").path("count").asInt(works.size()));
    out.put("page", page);
    out.put("works", works);
    return out;
  }

  /** The works a work cites (first 50, in OpenAlex order). */
  public Map<String, Object> references(String input) {
    Map<String, Object> work = work(input);
    String id = (String) work.get("openalexId");
    if (id == null || id.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "REFERENCES_UNAVAILABLE");
    JsonNode full = get(alex("/works/" + id, Map.of("select", "referenced_works")));
    List<String> ids = new ArrayList<>();
    for (JsonNode ref : full.path("referenced_works")) { if (ids.size() < 50) ids.add(shortId(ref.asText())); }
    if (ids.isEmpty()) return Map.of("count", 0, "page", 1, "works", List.of());
    Map<String, Object> result = page(get(alex("/works", Map.of("filter", "openalex_id:" + String.join("|", ids), "per-page", "50"))), 1);
    result.put("count", full.path("referenced_works").size());
    return result;
  }

  /** Works citing a work, newest first, optionally only those published since a date. */
  public Map<String, Object> citing(String input, int page, String since) {
    Map<String, Object> work = work(input);
    String id = (String) work.get("openalexId");
    if (id == null || id.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "CITATIONS_UNAVAILABLE");
    String filter = "cites:" + id + (since != null && since.matches("\\d{4}-\\d{2}-\\d{2}") ? ",from_publication_date:" + since : "");
    return page(get(alex("/works", Map.of("filter", filter, "sort", "publication_date:desc", "per-page", "25", "page", String.valueOf(Math.max(1, Math.min(page, 40)))))), page);
  }

  /** Literature search with optional year range and work type. */
  public Map<String, Object> search(String query, Integer fromYear, Integer toYear, String type, int page) {
    if (query == null || query.isBlank() || query.length() > 500) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "QUERY_INVALID");
    List<String> filters = new ArrayList<>();
    if (fromYear != null) filters.add("from_publication_date:" + fromYear + "-01-01");
    if (toYear != null) filters.add("to_publication_date:" + toYear + "-12-31");
    if (type != null && type.matches("article|review|preprint|book|book-chapter|dissertation")) filters.add("type:" + type);
    Map<String, String> params = new LinkedHashMap<>();
    params.put("search", query.trim());
    params.put("per-page", "25");
    params.put("page", String.valueOf(Math.max(1, Math.min(page, 40))));
    if (!filters.isEmpty()) params.put("filter", String.join(",", filters));
    return page(get(alex("/works", params)), page);
  }

  /** Integrity of cited works: retraction flag, Crossref update notices, published version of preprints. */
  public List<Map<String, Object>> check(List<String> dois) {
    if (dois == null || dois.size() > MAX_CHECK) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "CHECK_ITEMS_INVALID");
    List<Map<String, Object>> results = new ArrayList<>();
    for (String raw : dois) {
      Map<String, Object> out = new LinkedHashMap<>();
      Map<String, String> id = identify(raw);
      String doi = id == null ? null : id.get("doi");
      out.put("input", raw);
      if (doi == null) { out.put("error", "IDENTIFIER_NOT_RECOGNIZED"); results.add(out); continue; }
      out.put("doi", doi);
      List<Map<String, String>> notices = new ArrayList<>();
      try {
        JsonNode updates = get(crossref + "/works?rows=10&filter=" + URLEncoder.encode("updates:" + doi, StandardCharsets.UTF_8));
        for (JsonNode notice : updates.path("message").path("items")) {
          for (JsonNode update : notice.path("update-to")) {
            if (!doi.equalsIgnoreCase(update.path("DOI").asText(""))) continue;
            JsonNode date = update.path("updated").path("date-parts").path(0);
            notices.add(Map.of("type", update.path("type").asText("update"), "doi", notice.path("DOI").asText("").toLowerCase(Locale.ROOT),
                "date", date.isArray() && date.size() > 0 ? date.path(0).asText() + (date.size() > 1 ? String.format("-%02d", date.path(1).asInt()) : "") : ""));
          }
        }
      } catch (ResponseStatusException unavailable) {
        out.put("noticeError", unavailable.getReason());
      }
      boolean retracted = notices.stream().anyMatch(notice -> notice.get("type").toLowerCase(Locale.ROOT).contains("retract"));
      try {
        Map<String, Object> work = work(doi);
        retracted = retracted || Boolean.TRUE.equals(work.get("isRetracted"));
        if (work.get("publishedDoi") != null) out.put("publishedDoi", work.get("publishedDoi"));
        out.put("isPreprint", work.get("isPreprint"));
        out.put("title", work.get("title"));
      } catch (ResponseStatusException missing) {
        out.put("error", missing.getReason());
      }
      if (out.get("publishedDoi") == null && !doi.startsWith("10.48550/")) {
        try {
          JsonNode message = get(crossref + "/works/" + URLEncoder.encode(doi, StandardCharsets.UTF_8).replace("%2F", "/")).path("message");
          String published = message.path("relation").path("is-preprint-of").path(0).path("id").asText("");
          if (!published.isEmpty()) out.put("publishedDoi", published.toLowerCase(Locale.ROOT));
        } catch (ResponseStatusException ignored) {
          // Crossref may not hold DataCite or non-Crossref DOIs; OpenAlex answered above.
        }
      }
      out.put("notices", notices);
      out.put("retracted", retracted);
      results.add(out);
    }
    return results;
  }
}
