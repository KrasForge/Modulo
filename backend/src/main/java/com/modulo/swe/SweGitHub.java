package com.modulo.swe;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Reads public repositories on GitHub: pull requests, releases, checks and the source. It has no credentials, so it can neither see
 * a private repository nor change anything. The hosts are fixed and a repository is a validated name, never an address.
 * GitHub allows 60 such requests in an hour, so each answer is kept for some minutes.
 */
@Component
public class SweGitHub {
  static final Pattern REPO = Pattern.compile("[A-Za-z0-9-]{1,39}/(?!\\.{1,2}$)[A-Za-z0-9._-]{1,100}");
  private static final Pattern SHA = Pattern.compile("[0-9a-f]{40}");
  private static final long KEEP_NANOS = Duration.ofMinutes(10).toNanos();
  private static final int MOST_ANSWER = 16 << 20;
  private static final int MOST_FILE = 512 << 10;
  private static final long MOST_SOURCE = 48L << 20;
  private static final int MOST_ENTRIES = 60_000;
  private static final int PAGES = 3;
  private static final Set<String> SOURCE = Set.of("py", "ts", "tsx", "js", "jsx", "mjs", "java", "rs", "kt", "nix", "lp", "dl", "sql", "sh", "md",
      // Hardware: descriptions, constraints, register maps, formal tasks and generated headers.
      "vhd", "vhdl", "v", "sv", "svh", "rdl", "sby", "h", "hpp");
  private static final Pattern SKIPPED = Pattern.compile("(^|/)(node_modules|dist|build|target|vendor|third_party|\\.git)/|\\.min\\.js$");

  /** The source of one commit: path to text. */
  public record Source(String commit, Map<String, String> files) {}

  private record Kept<T>(T value, long until) {}

  private final String api;
  private final String archive;
  private final ObjectMapper json;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();
  private final Map<String, Kept<JsonNode>> answers = new LinkedHashMap<>(16, 0.75f, true) {
    @Override
    protected boolean removeEldestEntry(Map.Entry<String, Kept<JsonNode>> eldest) {
      return size() > 60;
    }
  };
  /** Only the newest one, because the source of a large repository takes tens of megabytes. */
  private String sourceKey;
  private Kept<Source> source;

  public SweGitHub(@Value("${modulo.swe.github-api:https://api.github.com}") String api,
      @Value("${modulo.swe.github-archive:https://codeload.github.com}") String archive, ObjectMapper json) {
    this.api = api;
    this.archive = archive;
    this.json = json;
  }

  public static String repo(String name) {
    if (name == null || !REPO.matcher(name).matches()) throw new SweProblem(400, "invalid_repository");
    return name;
  }

  /** What the views need of the pull requests and releases, and no more. */
  public ObjectNode delivery(String name) {
    String repo = repo(name);
    ObjectNode said = json.createObjectNode();
    ArrayNode pulls = said.putArray("pulls");
    for (JsonNode pull : get("/repos/" + repo + "/pulls?state=open&per_page=100")) pulls.add(pull(pull));
    boolean complete = false;
    for (int page = 1; page <= PAGES && !complete; page++) {
      JsonNode closed = get("/repos/" + repo + "/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=" + page);
      for (JsonNode pull : closed) if (pull.hasNonNull("merged_at")) pulls.add(pull(pull));
      complete = closed.size() < 100;
    }
    said.put("complete", complete);
    ArrayNode releases = said.putArray("releases");
    for (JsonNode release : get("/repos/" + repo + "/releases?per_page=50")) {
      if (!release.path("draft").asBoolean()) releases.addObject().put("tag", release.path("tag_name").asText()).put("at", release.path("published_at").asText());
    }
    return said;
  }

  private ObjectNode pull(JsonNode pull) {
    return json.createObjectNode().put("number", pull.path("number").asInt()).put("title", pull.path("title").asText())
        .put("url", "https://github.com/" + pull.path("base").path("repo").path("full_name").asText() + "/pull/" + pull.path("number").asInt())
        .put("head", pull.path("head").path("ref").asText()).put("base", pull.path("base").path("ref").asText())
        .put("sha", pull.path("head").path("sha").asText()).put("draft", pull.path("draft").asBoolean())
        .put("created_at", pull.path("created_at").asText()).put("merged_at", pull.path("merged_at").asText(null))
        .put("merge_sha", pull.path("merge_commit_sha").asText(null))
        // Only to find what a revert took back.
        .put("reverts", reverted(pull.path("title").asText(), pull.path("body").asText("")));
  }

  private static final Pattern REVERTS = Pattern.compile("(?i)\\breverts?\\b[^#\\n]{0,120}#(\\d{1,7})");

  static Integer reverted(String title, String body) {
    if (!title.toLowerCase(java.util.Locale.ROOT).startsWith("revert")) return null;
    var found = REVERTS.matcher(title + "\n" + body);
    return found.find() ? Integer.valueOf(found.group(1)) : Integer.valueOf(0);
  }

  /** One pull request as it is now. */
  public JsonNode pull(String repo, int number) {
    return get("/repos/" + repo(repo) + "/pulls/" + number);
  }

  /** The newest pull request of a branch of this repository that is open or merged and not older than {@code since}. */
  public Integer pullOfBranch(String name, String branch, java.time.Instant since) {
    String repo = repo(name);
    String head = java.net.URLEncoder.encode(repo.substring(0, repo.indexOf('/')) + ":" + branch, java.nio.charset.StandardCharsets.UTF_8);
    for (JsonNode pull : get("/repos/" + repo + "/pulls?state=all&sort=created&direction=desc&per_page=10&head=" + head)) {
      if (!"open".equals(pull.path("state").asText()) && !pull.hasNonNull("merged_at")) continue;
      if (since != null && java.time.Instant.parse(pull.path("created_at").asText()).isBefore(since)) continue;
      return pull.path("number").asInt();
    }
    return null;
  }

  /** The checks of a commit by name: success, failure or pending. */
  public Map<String, String> checks(String repo, String sha) {
    if (sha == null || !SHA.matcher(sha).matches()) throw new SweProblem(400, "invalid_commit");
    Map<String, String> found = new TreeMap<>();
    JsonNode said = get("/repos/" + repo(repo) + "/commits/" + sha + "/check-runs?filter=latest&per_page=100");
    for (JsonNode run : said.path("check_runs")) {
      String conclusion = run.path("conclusion").asText("");
      found.merge(run.path("name").asText(), !"completed".equals(run.path("status").asText()) ? "pending"
          : Set.of("success", "neutral", "skipped").contains(conclusion) ? "success" : "failure", (a, b) -> a.equals("success") ? b : a);
    }
    if (said.path("total_count").asInt() > 100) found.put("(more than 100 checks)", "pending");
    return found;
  }

  public String head(String repo) {
    JsonNode commits = get("/repos/" + repo(repo) + "/commits?per_page=1");
    String sha = commits.path(0).path("sha").asText("");
    if (!SHA.matcher(sha).matches()) throw new SweProblem(502, "github_unreadable");
    return sha;
  }

  public synchronized Source source(String name) {
    String repo = repo(name);
    if (repo.equals(sourceKey) && source.until() - System.nanoTime() > 0) return source.value();
    String sha = head(repo);
    if (!repo.equals(sourceKey) || !source.value().commit().equals(sha)) {
      Source next = new Source(sha, download(repo, sha));
      source = new Kept<>(next, 0);
      sourceKey = repo;
    }
    source = new Kept<>(source.value(), System.nanoTime() + KEEP_NANOS);
    return source.value();
  }

  private Map<String, String> download(String repo, String sha) {
    HttpResponse<InputStream> answer = send(archive + "/" + repo + "/zip/" + sha, Duration.ofSeconds(60));
    try (InputStream body = answer.body()) {
      if (answer.statusCode() != 200) throw refused(answer);
      Map<String, String> files = new TreeMap<>();
      long total = 0;
      int entries = 0;
      ZipInputStream zip = new ZipInputStream(body, StandardCharsets.UTF_8);
      for (ZipEntry entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
        if (++entries > MOST_ENTRIES) throw new SweProblem(413, "repository_too_large");
        String path = entry.getName().substring(entry.getName().indexOf('/') + 1);
        if (entry.isDirectory() || !SOURCE.contains(path.substring(path.lastIndexOf('.') + 1)) || SKIPPED.matcher(path).find()) continue;
        byte[] content = zip.readNBytes(MOST_FILE + 1);
        if (content.length > MOST_FILE) continue;
        total += content.length;
        if (total > MOST_SOURCE) throw new SweProblem(413, "repository_too_large");
        files.put(path, new String(content, StandardCharsets.UTF_8));
      }
      return files;
    } catch (IOException broken) {
      throw new SweProblem(502, "github_unavailable");
    }
  }

  private JsonNode get(String path) {
    synchronized (answers) {
      Kept<JsonNode> kept = answers.get(path);
      if (kept != null && kept.until() - System.nanoTime() > 0) return kept.value();
    }
    HttpResponse<InputStream> answer = send(api + path, Duration.ofSeconds(20));
    try (InputStream body = answer.body()) {
      if (answer.statusCode() != 200) throw refused(answer);
      byte[] content = body.readNBytes(MOST_ANSWER + 1);
      if (content.length > MOST_ANSWER) throw new SweProblem(502, "github_unreadable");
      JsonNode said = json.readTree(content);
      // The state of checks and of one pull request decides whether a package may move on.
      long keep = path.contains("/check-runs") || path.matches(".*/pulls/\\d+") ? KEEP_NANOS / 20 : KEEP_NANOS;
      synchronized (answers) {
        answers.put(path, new Kept<>(said, System.nanoTime() + keep));
      }
      return said;
    } catch (IOException broken) {
      throw new SweProblem(502, "github_unavailable");
    }
  }

  private HttpResponse<InputStream> send(String address, Duration atMost) {
    try {
      return http.send(HttpRequest.newBuilder(URI.create(address)).timeout(atMost).header("Accept", "application/vnd.github+json")
          .header("User-Agent", "modulo").GET().build(), HttpResponse.BodyHandlers.ofInputStream());
    } catch (IOException unreachable) {
      throw new SweProblem(502, "github_unavailable");
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      throw new SweProblem(503, "github_unavailable");
    }
  }

  private static SweProblem refused(HttpResponse<?> answer) {
    return switch (answer.statusCode()) {
      case 403, 429 -> new SweProblem(503, "github_rate_limited");
      case 301, 404 -> new SweProblem(422, "repository_not_public");
      default -> new SweProblem(502, "github_unavailable");
    };
  }
}
