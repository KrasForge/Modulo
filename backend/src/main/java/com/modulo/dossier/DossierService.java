package com.modulo.dossier;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxFeeds;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.integrations.noesis.NoesisInbox;
import com.modulo.integrations.praxis.PraxisEvidence;
import java.time.Instant;
import java.util.*;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Dossiers and receipts in Knowledge: kept as they were issued, read again by their digest. */
@Service
public class DossierService {
  public record Entry(String sha256, String kind, String series, Long revision, String title, String madeAt, String integrity, String createdAt) {}
  public record Sources(boolean noesis, boolean metron) {}

  private static final Logger log = LoggerFactory.getLogger(DossierService.class);
  static final int MOST_CHARS = 8_000_000;
  private static final int SHOWN = 500;
  private static final String FIELDS = "sha256, kind, series, revision, title, made_at, integrity, created_at";
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final NoesisInbox noesis;
  private final McpClient metron;
  private final InboxFeeds feeds;

  @Autowired
  public DossierService(JdbcTemplate jdbc, ObjectMapper json, NoesisInbox noesis, InboxFeeds feeds, @Value("${modulo.dossiers.metron.url:http://localhost:8150}") String url,
      @Value("${modulo.dossiers.metron.token-file:}") String token, @Value("${modulo.dossiers.metron.ca-file:}") String ca,
      @Value("${modulo.dossiers.metron.client-cert-file:}") String certificate, @Value("${modulo.dossiers.metron.client-key-file:}") String key) {
    this(jdbc, json, noesis, McpClient.of(json, "modulo.dossiers.metron", new McpClient.Settings(url, token, ca, certificate, key)), feeds);
  }

  DossierService(JdbcTemplate jdbc, ObjectMapper json, NoesisInbox noesis, McpClient metron, InboxFeeds feeds) {
    this.jdbc = jdbc;
    this.json = json;
    this.noesis = noesis;
    this.metron = metron;
    this.feeds = feeds;
  }

  /** What this account may fetch. Modulo asks with its own credentials, so only the reviewer may. */
  public Sources sources(long owner) {
    boolean reviewer = feeds.reviewer().filter(one -> one == owner).isPresent();
    return new Sources(reviewer && noesis.polled(), reviewer && metron != null);
  }

  public List<Entry> list(long owner) {
    return jdbc.query("select " + FIELDS + " from dossiers where owner_id = ? order by created_at desc, sha256 limit " + SHOWN,
        (row, n) -> new Entry(row.getString("sha256"), row.getString("kind"), row.getString("series"), row.getObject("revision", Long.class),
            row.getString("title"), row.getString("made_at"), row.getString("integrity"), row.getTimestamp("created_at").toInstant().toString()), owner);
  }

  public String body(long owner, String sha256) {
    return jdbc.queryForList("select body from dossiers where owner_id = ? and sha256 = ?", String.class, owner, sha256).stream().findFirst()
        .orElseThrow(() -> new DossierException(HttpStatus.NOT_FOUND, "DossierNotFound", ""));
  }

  public boolean delete(long owner, String sha256) {
    return jdbc.update("delete from dossiers where owner_id = ? and sha256 = ?", owner, sha256) > 0;
  }

  /** The same document again changes nothing. */
  public Entry keep(long owner, String text) {
    if (text == null || text.length() > MOST_CHARS) throw new DossierException(HttpStatus.PAYLOAD_TOO_LARGE, "DossierTooLarge", "");
    try {
      return keep(owner, DossierFormat.read(text));
    } catch (IllegalArgumentException wrong) {
      throw new DossierException(HttpStatus.BAD_REQUEST, "DossierInvalid", wrong.getMessage());
    }
  }

  public Entry fetchReport(long owner, String namespace, String reportId) {
    if (!sources(owner).noesis()) throw new DossierException(HttpStatus.FORBIDDEN, "DossierSourceNotAvailable", "");
    return keep(owner, received(ask(() -> noesis.client().call("export_authored_report", Map.of("namespace", namespace, "report_id", reportId)))));
  }

  /** The tables of Metron, as Metron describes them. */
  public JsonNode tables(long owner) {
    requireMetron(owner);
    return ask(() -> metron.call("list_assets_and_lineage", Map.of())).path("assets");
  }

  /** The contract and the origin of a table, as they are now. */
  public Entry fetchTable(long owner, String asset) {
    requireMetron(owner);
    ObjectNode table = json.createObjectNode();
    table.put("contract", DossierFormat.TABLE);
    table.put("asset", asset);
    table.put("taken_at", Instant.now().toString());
    table.set("definition", ask(() -> metron.call("get_contract_and_schema", Map.of("asset", asset))));
    table.set("lineage", ask(() -> metron.call("list_assets_and_lineage", Map.of("asset", asset))));
    return keep(owner, received(table));
  }

  private DossierFormat.Read received(JsonNode body) {
    try {
      return DossierFormat.read(body);
    } catch (IllegalArgumentException wrong) {
      log.warn("Dossier refused: {}", wrong.getMessage());
      throw new DossierException(HttpStatus.BAD_GATEWAY, "DossierInvalid", wrong.getMessage());
    }
  }

  private Entry keep(long owner, DossierFormat.Read one) {
    String body = PraxisEvidence.canonical(one.body());
    if (body.length() > MOST_CHARS) throw new DossierException(HttpStatus.PAYLOAD_TOO_LARGE, "DossierTooLarge", "");
    String sha256 = PraxisEvidence.digest(one.body());
    jdbc.update("insert into dossiers (owner_id, sha256, kind, series, revision, title, made_at, integrity, body) values (?, ?, ?, ?, ?, ?, ?, ?, ?) "
        + "on conflict (owner_id, sha256) do nothing", owner, sha256, one.kind(), fit(one.series(), 500), one.revision(), fit(one.title(), 500),
        one.madeAt() == null ? null : fit(one.madeAt(), 40), one.integrity(), body);
    return jdbc.queryForObject("select " + FIELDS + " from dossiers where owner_id = ? and sha256 = ?", (row, n) -> new Entry(sha256, one.kind(),
        row.getString("series"), row.getObject("revision", Long.class), row.getString("title"), row.getString("made_at"), row.getString("integrity"),
        row.getTimestamp("created_at").toInstant().toString()), owner, sha256);
  }

  private void requireMetron(long owner) {
    if (!sources(owner).metron()) throw new DossierException(HttpStatus.FORBIDDEN, "DossierSourceNotAvailable", "");
  }

  private JsonNode ask(Supplier<JsonNode> call) {
    try {
      return call.get();
    } catch (McpClient.ToolRefused no) {
      log.warn("Dossier not given: {}", no.getMessage());
      throw new DossierException(HttpStatus.BAD_GATEWAY, "DossierRefused", "");
    } catch (RuntimeException unavailable) {
      log.warn("Dossier not read: {}", unavailable.toString());
      throw new DossierException(HttpStatus.SERVICE_UNAVAILABLE, "DossierSourceUnavailable", "");
    }
  }

  private static String fit(String text, int most) {
    String plain = text.replace("\u0000", "");
    return plain.length() <= most ? plain : plain.substring(0, plain.offsetByCodePoints(0, plain.codePointCount(0, most - 1)));
  }
}
