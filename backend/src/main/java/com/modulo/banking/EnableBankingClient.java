package com.modulo.banking;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Client for the Enable Banking API (PSD2 account information), authenticated
 * with a short-lived RS256 JWT signed by the application's private key. It
 * never sees bank credentials: the user approves access at their bank, and
 * Enable Banking returns a session whose accounts can then be read.
 *
 * The API base URL, application id, key file and redirect URL are fixed
 * configuration; the redirect URL in particular is never taken from a client,
 * so authorization codes can only be returned to this deployment.
 */
@Component
public class EnableBankingClient {
  private static final Logger log = LoggerFactory.getLogger(EnableBankingClient.class);
  static final int MAX_PAGES = 200;
  private static final Duration TOKEN_TTL = Duration.ofHours(1);

  private final String appId;
  private final PrivateKey key;
  private final String redirectUrl;
  private final URI api;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
  private final ObjectMapper json = new ObjectMapper();
  private String token;
  private Instant tokenExpires = Instant.EPOCH;

  public EnableBankingClient(
      @Value("${modulo.enablebanking.app-id:}") String appId,
      @Value("${modulo.enablebanking.private-key-file:}") String keyFile,
      @Value("${modulo.enablebanking.redirect-url:}") String redirectUrl,
      @Value("${modulo.enablebanking.api-url:https://api.enablebanking.com}") String apiUrl) {
    this.appId = appId == null ? "" : appId.strip();
    this.redirectUrl = redirectUrl == null ? "" : redirectUrl.strip();
    this.api = URI.create(apiUrl.replaceAll("/+$", "") + "/");
    PrivateKey loaded = null;
    if (keyFile != null && !keyFile.isBlank()) {
      try {
        loaded = parsePrivateKey(Files.readString(Path.of(keyFile.strip())));
      } catch (Exception error) {
        log.error("Enable Banking private key could not be read from {}: {}", keyFile, error.getMessage());
      }
    }
    this.key = loaded;
  }

  public boolean configured() {
    return !appId.isEmpty() && key != null && !redirectUrl.isEmpty();
  }

  public String redirectUrl() {
    return redirectUrl;
  }

  /** What is missing, for the status endpoint; never the values themselves. */
  public List<String> missingConfiguration() {
    List<String> missing = new ArrayList<>();
    if (appId.isEmpty()) missing.add("MODULO_ENABLEBANKING_APP_ID");
    if (key == null) missing.add("MODULO_ENABLEBANKING_PRIVATE_KEY_FILE");
    if (redirectUrl.isEmpty()) missing.add("MODULO_ENABLEBANKING_REDIRECT_URL");
    return missing;
  }

  // ── API calls ──────────────────────────────────────────────────────────

  public List<Map<String, Object>> aspsps(String country) {
    JsonNode body = call("GET", "aspsps?service=AIS&psu_type=personal&country=" + encode(country), null);
    List<Map<String, Object>> result = new ArrayList<>();
    for (JsonNode item : body.path("aspsps")) {
      Map<String, Object> aspsp = new LinkedHashMap<>();
      aspsp.put("name", item.path("name").asText());
      aspsp.put("country", item.path("country").asText());
      aspsp.put("logo", item.path("logo").asText(""));
      aspsp.put("beta", item.path("beta").asBoolean(false));
      aspsp.put("maximumConsentValidity", item.path("maximum_consent_validity").asLong(0));
      result.add(aspsp);
    }
    return result;
  }

  public record StartedAuth(String url, String authorizationId) {}

  public StartedAuth startAuth(String aspspName, String country, Instant validUntil, String state) {
    ObjectNode body = json.createObjectNode();
    body.putObject("access").put("valid_until", DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(validUntil.atOffset(ZoneOffset.UTC)));
    body.putObject("aspsp").put("name", aspspName).put("country", country);
    body.put("state", state);
    body.put("redirect_url", redirectUrl);
    body.put("psu_type", "personal");
    JsonNode reply = call("POST", "auth", body);
    return new StartedAuth(reply.path("url").asText(), reply.path("authorization_id").asText());
  }

  public record BankAccount(String uid, String iban, String name, String currency, String product) {}
  public record BankSession(String sessionId, String aspspName, String aspspCountry, Instant validUntil, List<BankAccount> accounts) {}

  public BankSession createSession(String code) {
    ObjectNode body = json.createObjectNode().put("code", code);
    JsonNode reply = call("POST", "sessions", body);
    List<BankAccount> accounts = new ArrayList<>();
    for (JsonNode account : reply.path("accounts")) {
      String uid = account.path("uid").asText("");
      if (uid.isEmpty()) continue;
      accounts.add(new BankAccount(uid, account.path("account_id").path("iban").asText(""), account.path("name").asText(""),
          account.path("currency").asText(""), account.path("product").asText("")));
    }
    return new BankSession(reply.path("session_id").asText(), reply.path("aspsp").path("name").asText(),
        reply.path("aspsp").path("country").asText(), instant(reply.path("access").path("valid_until").asText("")), accounts);
  }

  /** Live session status from the provider: AUTHORIZED, EXPIRED, REVOKED, … */
  public String sessionStatus(String sessionId) {
    return call("GET", "sessions/" + encode(sessionId), null).path("status").asText("UNKNOWN");
  }

  public void deleteSession(String sessionId) {
    call("DELETE", "sessions/" + encode(sessionId), null);
  }

  public record BankTransaction(String entryReference, String date, BigDecimal amount, String currency, String counterparty, String purpose) {}
  public record Transactions(List<BankTransaction> booked, int pending) {}

  /**
   * Booked transactions since `dateFrom`, all pages. Pending ones are counted
   * but not returned: their text and amount can still change, which would
   * break duplicate detection on the client.
   */
  public Transactions transactions(String accountUid, String dateFrom) {
    List<BankTransaction> booked = new ArrayList<>();
    int pending = 0;
    String continuation = null;
    for (int page = 0; page < MAX_PAGES; page++) {
      String path = "accounts/" + encode(accountUid) + "/transactions?date_from=" + encode(dateFrom)
          + (continuation == null ? "" : "&continuation_key=" + encode(continuation));
      JsonNode reply = call("GET", path, null);
      for (JsonNode item : reply.path("transactions")) {
        String status = item.path("status").asText("BOOK");
        if ("PDNG".equals(status) || "HOLD".equals(status) || "SCHD".equals(status)) { pending++; continue; }
        if (!"BOOK".equals(status)) continue;
        BankTransaction transaction = transaction(item);
        if (transaction != null) booked.add(transaction);
      }
      JsonNode next = reply.path("continuation_key");
      if (next.isMissingNode() || next.isNull() || next.asText("").isEmpty()) return new Transactions(booked, pending);
      continuation = next.asText();
    }
    throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "BANK_TOO_MANY_PAGES");
  }

  static BankTransaction transaction(JsonNode item) {
    String date = firstText(item, "booking_date", "value_date", "transaction_date");
    String amountText = item.path("transaction_amount").path("amount").asText("");
    if (date.length() < 10 || amountText.isEmpty()) return null;
    BigDecimal amount;
    try { amount = new BigDecimal(amountText).abs(); } catch (NumberFormatException error) { return null; }
    boolean debit = "DBIT".equals(item.path("credit_debit_indicator").asText());
    if (debit) amount = amount.negate();
    String counterparty = item.path(debit ? "creditor" : "debtor").path("name").asText("");
    List<String> lines = new ArrayList<>();
    for (JsonNode line : item.path("remittance_information")) if (!line.asText("").isBlank()) lines.add(line.asText().strip());
    String purpose = lines.isEmpty() ? item.path("note").asText("") : String.join(" ", lines);
    if (purpose.isEmpty()) purpose = item.path("bank_transaction_code").path("description").asText("");
    return new BankTransaction(item.path("entry_reference").asText(""), date.substring(0, 10), amount,
        item.path("transaction_amount").path("currency").asText(""), counterparty.strip(), purpose.strip());
  }

  public record Balance(BigDecimal amount, String currency, String type, String date) {}
  private static final List<String> BALANCE_PREFERENCE = List.of("CLBD", "ITBD", "XPCD", "ITAV", "CLAV", "OPBD", "VALU", "OTHR");

  /** The most "booked" balance the bank offers: closing booked first, available amounts last. */
  public Balance balance(String accountUid) {
    JsonNode reply = call("GET", "accounts/" + encode(accountUid) + "/balances", null);
    JsonNode best = null;
    int bestRank = Integer.MAX_VALUE;
    for (JsonNode item : reply.path("balances")) {
      int rank = BALANCE_PREFERENCE.indexOf(item.path("balance_type").asText());
      if (rank < 0) rank = BALANCE_PREFERENCE.size();
      if (rank < bestRank) { best = item; bestRank = rank; }
    }
    if (best == null) return null;
    String date = firstText(best, "reference_date", "last_change_date_time");
    return new Balance(new BigDecimal(best.path("balance_amount").path("amount").asText("0")),
        best.path("balance_amount").path("currency").asText(""), best.path("balance_type").asText(""),
        date.length() >= 10 ? date.substring(0, 10) : "");
  }

  // ── Plumbing ───────────────────────────────────────────────────────────

  private JsonNode call(String method, String path, JsonNode body) {
    if (!configured()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "BANKING_NOT_CONFIGURED");
    try {
      HttpRequest.Builder request = HttpRequest.newBuilder(api.resolve(path)).timeout(Duration.ofSeconds(60))
          .header("Authorization", "Bearer " + bearer()).header("Accept", "application/json");
      if (body != null) request.header("Content-Type", "application/json").method(method, HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
      else request.method(method, HttpRequest.BodyPublishers.noBody());
      HttpResponse<String> response = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
      JsonNode reply = response.body() == null || response.body().isBlank() ? json.createObjectNode() : json.readTree(response.body());
      if (response.statusCode() / 100 != 2) {
        String code = reply.path("error").asText(reply.path("code").asText("HTTP_" + response.statusCode()));
        String message = reply.path("message").asText("");
        log.warn("Enable Banking {} {} failed: {} {}", method, path.replaceAll("\\?.*", ""), response.statusCode(), code);
        HttpStatus status = response.statusCode() == 401 || response.statusCode() == 403 ? HttpStatus.BAD_GATEWAY
            : response.statusCode() == 404 ? HttpStatus.NOT_FOUND
            : response.statusCode() == 422 || response.statusCode() == 400 ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.BAD_GATEWAY;
        String reason = "BANK_" + code + (message.isEmpty() ? "" : ": " + message);
        throw new ResponseStatusException(status, reason.length() > 300 ? reason.substring(0, 300) : reason);
      }
      return reply;
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "BANK_UNREACHABLE");
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "BANK_UNREACHABLE");
    }
  }

  synchronized String bearer() {
    Instant now = Instant.now();
    if (token != null && now.isBefore(tokenExpires.minusSeconds(60))) return token;
    long iat = now.getEpochSecond();
    String header = base64Url(("{\"typ\":\"JWT\",\"alg\":\"RS256\",\"kid\":" + jsonString(appId) + "}").getBytes(StandardCharsets.UTF_8));
    String payload = base64Url(("{\"iss\":\"enablebanking.com\",\"aud\":\"api.enablebanking.com\",\"iat\":" + iat + ",\"exp\":" + (iat + TOKEN_TTL.getSeconds()) + "}").getBytes(StandardCharsets.UTF_8));
    try {
      Signature signer = Signature.getInstance("SHA256withRSA");
      signer.initSign(key);
      signer.update((header + "." + payload).getBytes(StandardCharsets.US_ASCII));
      token = header + "." + payload + "." + base64Url(signer.sign());
      tokenExpires = now.plus(TOKEN_TTL);
      return token;
    } catch (Exception error) {
      throw new IllegalStateException("Could not sign the Enable Banking token", error);
    }
  }

  /** PEM private key, PKCS#8 ("BEGIN PRIVATE KEY") or PKCS#1 ("BEGIN RSA PRIVATE KEY"). */
  static PrivateKey parsePrivateKey(String pem) throws Exception {
    boolean pkcs1 = pem.contains("BEGIN RSA PRIVATE KEY");
    byte[] der = Base64.getMimeDecoder().decode(pem.replaceAll("-----[A-Z ]+-----", "").replaceAll("\\s", ""));
    if (pkcs1) der = wrapPkcs1(der);
    return KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(der));
  }

  /** Wrap a PKCS#1 RSAPrivateKey in a PKCS#8 PrivateKeyInfo. */
  private static byte[] wrapPkcs1(byte[] pkcs1) {
    byte[] algorithm = {0x30, 0x0d, 0x06, 0x09, 0x2a, (byte) 0x86, 0x48, (byte) 0x86, (byte) 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00};
    byte[] version = {0x02, 0x01, 0x00};
    byte[] octet = concat(new byte[] {0x04}, length(pkcs1.length), pkcs1);
    byte[] content = concat(version, algorithm, octet);
    return concat(new byte[] {0x30}, length(content.length), content);
  }

  private static byte[] length(int length) {
    if (length < 0x80) return new byte[] {(byte) length};
    if (length < 0x100) return new byte[] {(byte) 0x81, (byte) length};
    if (length < 0x10000) return new byte[] {(byte) 0x82, (byte) (length >> 8), (byte) length};
    return new byte[] {(byte) 0x83, (byte) (length >> 16), (byte) (length >> 8), (byte) length};
  }

  private static byte[] concat(byte[]... parts) {
    int size = 0;
    for (byte[] part : parts) size += part.length;
    byte[] result = new byte[size];
    int offset = 0;
    for (byte[] part : parts) { System.arraycopy(part, 0, result, offset, part.length); offset += part.length; }
    return result;
  }

  private static String base64Url(byte[] bytes) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
  }

  private String jsonString(String value) {
    try { return json.writeValueAsString(value); } catch (IOException error) { throw new IllegalStateException(error); }
  }

  private static String encode(String value) {
    return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
  }

  private static String firstText(JsonNode node, String... fields) {
    for (String field : fields) {
      String value = node.path(field).asText("");
      if (!value.isEmpty()) return value;
    }
    return "";
  }

  static Instant instant(String value) {
    if (value == null || value.isBlank()) return null;
    try { return OffsetDateTime.parse(value).toInstant(); } catch (Exception error) { return null; }
  }
}
