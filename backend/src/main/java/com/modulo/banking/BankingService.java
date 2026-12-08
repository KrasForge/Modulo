package com.modulo.banking;

import com.modulo.security.AuthenticatedUserService;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Bank connections per user. Every account read is checked against the
 * caller's own sessions, and every authorization is bound to a one-time state
 * created for that caller (so a returned code cannot be redeemed by anyone
 * else). Only connection metadata is stored; account data is relayed.
 */
@Service
public class BankingService {
  static final Duration AUTH_REQUEST_TTL = Duration.ofHours(1);
  static final int DEFAULT_CONSENT_DAYS = 180;

  private final JdbcTemplate jdbc;
  private final AuthenticatedUserService users;
  private final EnableBankingClient bank;
  private final SecureRandom random = new SecureRandom();

  public BankingService(JdbcTemplate jdbc, AuthenticatedUserService users, EnableBankingClient bank) {
    this.jdbc = jdbc;
    this.users = users;
    this.bank = bank;
  }

  public Map<String, Object> status() {
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("provider", "Enable Banking");
    result.put("configured", bank.configured());
    result.put("missing", bank.missingConfiguration());
    result.put("redirectUrl", bank.redirectUrl());
    return result;
  }

  public List<Map<String, Object>> aspsps(String country) {
    users.requireUserId();
    if (country == null || !country.matches("[A-Za-z]{2}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "COUNTRY_REQUIRED");
    return bank.aspsps(country.toUpperCase());
  }

  /** Start an approval at the bank; returns the URL to open and the state to bring back. */
  public Map<String, Object> startAuth(String aspspName, String country, Integer days) {
    long owner = users.requireUserId();
    if (aspspName == null || aspspName.isBlank() || aspspName.length() > 256) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ASPSP_REQUIRED");
    if (country == null || !country.matches("[A-Za-z]{2}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "COUNTRY_REQUIRED");
    String upper = country.toUpperCase();
    long maximum = bank.aspsps(upper).stream()
        .filter(item -> aspspName.equals(item.get("name")))
        .mapToLong(item -> ((Number) item.get("maximumConsentValidity")).longValue())
        .findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ASPSP_NOT_FOUND"));
    long seconds = Duration.ofDays(days == null || days < 1 ? DEFAULT_CONSENT_DAYS : Math.min(days, 730)).getSeconds();
    if (maximum > 0) seconds = Math.min(seconds, maximum - 60);
    Instant validUntil = Instant.now().plusSeconds(Math.max(3600, seconds));
    String state = HexFormat.of().formatHex(randomBytes());
    jdbc.update("DELETE FROM bank_auth_requests WHERE created_at < ?", Timestamp.from(Instant.now().minus(AUTH_REQUEST_TTL)));
    jdbc.update("INSERT INTO bank_auth_requests(state, owner_id, aspsp_name, aspsp_country) VALUES (?,?,?,?)", state, owner, aspspName, upper);
    EnableBankingClient.StartedAuth started = bank.startAuth(aspspName, upper, validUntil, state);
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("url", started.url());
    result.put("state", state);
    result.put("validUntil", validUntil.toString());
    return result;
  }

  /** Redeem the code the bank returned, for the caller's own pending state. */
  @Transactional
  public Map<String, Object> completeAuth(String code, String state) {
    long owner = users.requireUserId();
    if (code == null || code.isBlank() || state == null || state.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "CODE_AND_STATE_REQUIRED");
    int claimed = jdbc.update("DELETE FROM bank_auth_requests WHERE state=? AND owner_id=? AND created_at >= ?", state, owner,
        Timestamp.from(Instant.now().minus(AUTH_REQUEST_TTL)));
    if (claimed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "BANK_AUTH_STATE_UNKNOWN_OR_EXPIRED");
    EnableBankingClient.BankSession session = bank.createSession(code);
    jdbc.update("INSERT INTO bank_sessions(session_id, owner_id, aspsp_name, aspsp_country, valid_until) VALUES (?,?,?,?,?)",
        session.sessionId(), owner, session.aspspName(), session.aspspCountry(),
        session.validUntil() == null ? null : Timestamp.from(session.validUntil()));
    for (EnableBankingClient.BankAccount account : session.accounts()) {
      jdbc.update("INSERT INTO bank_session_accounts(account_uid, session_id, owner_id) VALUES (?,?,?)"
          + " ON CONFLICT (account_uid) DO UPDATE SET session_id=EXCLUDED.session_id, owner_id=EXCLUDED.owner_id"
          + " WHERE bank_session_accounts.owner_id=EXCLUDED.owner_id", account.uid(), session.sessionId(), owner);
    }
    return sessionView(session.sessionId(), session.aspspName(), session.aspspCountry(), session.validUntil(), session.accounts());
  }

  public List<Map<String, Object>> sessions() {
    long owner = users.requireUserId();
    List<Map<String, Object>> result = new ArrayList<>();
    jdbc.query("SELECT session_id, aspsp_name, aspsp_country, valid_until FROM bank_sessions WHERE owner_id=? ORDER BY created_at", row -> {
      String id = row.getString("session_id");
      Timestamp until = row.getTimestamp("valid_until");
      List<String> uids = jdbc.queryForList("SELECT account_uid FROM bank_session_accounts WHERE session_id=? AND owner_id=?", String.class, id, owner);
      Map<String, Object> view = new LinkedHashMap<>();
      view.put("sessionId", id);
      view.put("aspspName", row.getString("aspsp_name"));
      view.put("aspspCountry", row.getString("aspsp_country"));
      view.put("validUntil", until == null ? null : until.toInstant().toString());
      view.put("accountUids", uids);
      result.add(view);
    }, owner);
    return result;
  }

  public Map<String, Object> sessionStatus(String sessionId) {
    requireSession(sessionId);
    return Map.of("sessionId", sessionId, "status", bank.sessionStatus(sessionId));
  }

  @Transactional
  public void deleteSession(String sessionId) {
    long owner = requireSession(sessionId);
    try {
      bank.deleteSession(sessionId);
    } catch (ResponseStatusException error) {
      // An expired or revoked session is gone at the provider already; forget it here anyway.
      if (error.getStatusCode() != HttpStatus.NOT_FOUND && error.getStatusCode() != HttpStatus.UNPROCESSABLE_ENTITY) throw error;
    }
    jdbc.update("DELETE FROM bank_sessions WHERE session_id=? AND owner_id=?", sessionId, owner);
  }

  public Map<String, Object> transactions(String accountUid, String dateFrom) {
    requireAccount(accountUid);
    if (dateFrom == null || !dateFrom.matches("\\d{4}-\\d{2}-\\d{2}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "DATE_FROM_REQUIRED");
    EnableBankingClient.Transactions fetched = bank.transactions(accountUid, dateFrom);
    List<Map<String, Object>> rows = new ArrayList<>();
    for (EnableBankingClient.BankTransaction item : fetched.booked()) {
      Map<String, Object> row = new LinkedHashMap<>();
      row.put("entryReference", item.entryReference());
      row.put("date", item.date());
      row.put("amount", item.amount());
      row.put("currency", item.currency());
      row.put("counterparty", item.counterparty());
      row.put("purpose", item.purpose());
      rows.add(row);
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("transactions", rows);
    result.put("pending", fetched.pending());
    return result;
  }

  public Map<String, Object> balance(String accountUid) {
    requireAccount(accountUid);
    EnableBankingClient.Balance balance = bank.balance(accountUid);
    if (balance == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "BANK_BALANCE_UNAVAILABLE");
    return Map.of("amount", balance.amount(), "currency", balance.currency(), "type", balance.type(), "date", balance.date());
  }

  private long requireSession(String sessionId) {
    long owner = users.requireUserId();
    Integer found = jdbc.queryForObject("SELECT count(*) FROM bank_sessions WHERE session_id=? AND owner_id=?", Integer.class, sessionId, owner);
    if (found == null || found == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "BANK_SESSION_NOT_FOUND");
    return owner;
  }

  private void requireAccount(String accountUid) {
    long owner = users.requireUserId();
    Integer found = jdbc.queryForObject("SELECT count(*) FROM bank_session_accounts WHERE account_uid=? AND owner_id=?", Integer.class, accountUid, owner);
    if (found == null || found == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "BANK_ACCOUNT_NOT_FOUND");
  }

  private byte[] randomBytes() {
    byte[] bytes = new byte[24];
    random.nextBytes(bytes);
    return bytes;
  }

  private static Map<String, Object> sessionView(String id, String aspspName, String country, Instant validUntil, List<EnableBankingClient.BankAccount> accounts) {
    Map<String, Object> view = new LinkedHashMap<>();
    view.put("sessionId", id);
    view.put("aspspName", aspspName);
    view.put("aspspCountry", country);
    view.put("validUntil", validUntil == null ? null : validUntil.toString());
    List<Map<String, Object>> list = new ArrayList<>();
    for (EnableBankingClient.BankAccount account : accounts) {
      Map<String, Object> item = new LinkedHashMap<>();
      item.put("uid", account.uid());
      item.put("iban", account.iban());
      item.put("name", account.name());
      item.put("currency", account.currency());
      item.put("product", account.product());
      list.add(item);
    }
    view.put("accounts", list);
    return view;
  }
}
