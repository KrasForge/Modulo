package com.modulo.banking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class EnableBankingClientTest {
  private final ObjectMapper json = new ObjectMapper();
  private HttpServer server;
  private KeyPair keys;
  private final Map<String, String> lastBodies = new ConcurrentHashMap<>();
  private final Map<String, String> lastAuth = new ConcurrentHashMap<>();
  @TempDir Path dir;

  @BeforeEach
  void start() throws Exception {
    KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
    generator.initialize(2048);
    keys = generator.generateKeyPair();
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", this::handle);
    server.start();
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  private void handle(HttpExchange exchange) throws IOException {
    String path = exchange.getRequestURI().getPath();
    String query = exchange.getRequestURI().getRawQuery() == null ? "" : exchange.getRequestURI().getRawQuery();
    lastAuth.put(path, exchange.getRequestHeaders().getFirst("Authorization"));
    lastBodies.put(path, new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
    String body;
    int status = 200;
    if (path.equals("/aspsps")) {
      body = "{\"aspsps\":[{\"name\":\"ING\",\"country\":\"DE\",\"logo\":\"https://x/ing.png\",\"beta\":false,\"maximum_consent_validity\":15552000,\"psu_types\":[\"personal\"],\"auth_methods\":[]}]}";
    } else if (path.equals("/auth")) {
      body = "{\"url\":\"https://bank.example/approve\",\"authorization_id\":\"auth-1\",\"psu_id_hash\":\"h\"}";
    } else if (path.equals("/sessions")) {
      body = "{\"session_id\":\"s-1\",\"aspsp\":{\"name\":\"ING\",\"country\":\"DE\"},\"psu_type\":\"personal\",\"access\":{\"valid_until\":\"2027-05-20T10:00:00.000000+00:00\"},"
          + "\"accounts\":[{\"uid\":\"acc-1\",\"account_id\":{\"iban\":\"DE02500105170137075030\"},\"name\":\"Girokonto\",\"currency\":\"EUR\",\"product\":\"Girokonto\"},{\"name\":\"no uid\"}]}";
    } else if (path.equals("/accounts/acc-1/transactions") && !query.contains("continuation_key")) {
      body = "{\"transactions\":["
          + "{\"entry_reference\":\"e1\",\"transaction_amount\":{\"currency\":\"EUR\",\"amount\":\"45.67\"},\"credit_debit_indicator\":\"DBIT\",\"status\":\"BOOK\",\"booking_date\":\"2026-11-02\",\"creditor\":{\"name\":\"REWE Markt GmbH\"},\"debtor\":{\"name\":\"Me\"},\"remittance_information\":[\"Einkauf\",\"Filiale 12\"]},"
          + "{\"transaction_amount\":{\"currency\":\"EUR\",\"amount\":\"9.99\"},\"credit_debit_indicator\":\"DBIT\",\"status\":\"PDNG\",\"booking_date\":\"2026-11-03\"}"
          + "],\"continuation_key\":\"page2\"}";
    } else if (path.equals("/accounts/acc-1/transactions")) {
      body = "{\"transactions\":[{\"entry_reference\":\"e2\",\"transaction_amount\":{\"currency\":\"EUR\",\"amount\":\"3200.00\"},\"credit_debit_indicator\":\"CRDT\",\"status\":\"BOOK\",\"value_date\":\"2026-11-01\",\"debtor\":{\"name\":\"Arbeitgeber AG\"},\"remittance_information\":[],"
          + "\"note\":\"Gehalt\"}],\"continuation_key\":null}";
    } else if (path.equals("/accounts/acc-1/balances")) {
      body = "{\"balances\":[{\"name\":\"Available\",\"balance_amount\":{\"currency\":\"EUR\",\"amount\":\"1200.00\"},\"balance_type\":\"ITAV\"},"
          + "{\"name\":\"Booked\",\"balance_amount\":{\"currency\":\"EUR\",\"amount\":\"954.33\"},\"balance_type\":\"CLBD\",\"reference_date\":\"2026-11-02\"}]}";
    } else if (path.equals("/sessions/expired")) {
      status = 422;
      body = "{\"code\":422,\"error\":\"EXPIRED_SESSION\",\"message\":\"Session expired\"}";
    } else {
      status = 404;
      body = "{\"error\":\"NOT_FOUND\"}";
    }
    byte[] reply = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().add("Content-Type", "application/json");
    exchange.sendResponseHeaders(status, reply.length);
    exchange.getResponseBody().write(reply);
    exchange.close();
  }

  private EnableBankingClient client() throws IOException {
    Path key = dir.resolve("private.pem");
    String pem = "-----BEGIN PRIVATE KEY-----\n" + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(keys.getPrivate().getEncoded()) + "\n-----END PRIVATE KEY-----\n";
    Files.writeString(key, pem);
    return new EnableBankingClient("app-123", key.toString(), "https://modulo.example/app/wealth-balance-sheet", "http://127.0.0.1:" + server.getAddress().getPort());
  }

  @Test
  void reportsMissingConfigurationWithoutValues() {
    EnableBankingClient client = new EnableBankingClient("", "", "", "http://127.0.0.1:1");
    assertThat(client.configured()).isFalse();
    assertThat(client.missingConfiguration()).containsExactly("MODULO_ENABLEBANKING_APP_ID", "MODULO_ENABLEBANKING_PRIVATE_KEY_FILE", "MODULO_ENABLEBANKING_REDIRECT_URL");
    assertThatThrownBy(() -> client.aspsps("DE")).isInstanceOfSatisfying(ResponseStatusException.class,
        error -> assertThat(error.getReason()).isEqualTo("BANKING_NOT_CONFIGURED"));
  }

  @Test
  void signsRequestsWithAnRs256TokenForTheApplication() throws Exception {
    EnableBankingClient client = client();
    assertThat(client.aspsps("DE")).containsExactly(Map.of("name", "ING", "country", "DE", "logo", "https://x/ing.png", "beta", false, "maximumConsentValidity", 15552000L));
    String token = lastAuth.get("/aspsps").substring("Bearer ".length());
    String[] parts = token.split("\\.");
    JsonNode header = json.readTree(Base64.getUrlDecoder().decode(parts[0]));
    JsonNode claims = json.readTree(Base64.getUrlDecoder().decode(parts[1]));
    assertThat(header.path("alg").asText()).isEqualTo("RS256");
    assertThat(header.path("kid").asText()).isEqualTo("app-123");
    assertThat(claims.path("iss").asText()).isEqualTo("enablebanking.com");
    assertThat(claims.path("aud").asText()).isEqualTo("api.enablebanking.com");
    assertThat(claims.path("exp").asLong() - claims.path("iat").asLong()).isBetween(1L, 86400L);
    Signature verifier = Signature.getInstance("SHA256withRSA");
    verifier.initVerify(keys.getPublic());
    verifier.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
    assertThat(verifier.verify(Base64.getUrlDecoder().decode(parts[2]))).isTrue();
    // The token is reused until close to expiry.
    client.aspsps("DE");
    assertThat(lastAuth.get("/aspsps")).isEqualTo("Bearer " + token);
  }

  @Test
  void startsAuthorizationWithTheConfiguredRedirectAndPersonalAccess() throws Exception {
    EnableBankingClient client = client();
    EnableBankingClient.StartedAuth started = client.startAuth("ING", "DE", Instant.parse("2027-05-20T10:00:00Z"), "state-1");
    assertThat(started).isEqualTo(new EnableBankingClient.StartedAuth("https://bank.example/approve", "auth-1"));
    JsonNode body = json.readTree(lastBodies.get("/auth"));
    assertThat(body.path("redirect_url").asText()).isEqualTo("https://modulo.example/app/wealth-balance-sheet");
    assertThat(body.path("psu_type").asText()).isEqualTo("personal");
    assertThat(body.path("state").asText()).isEqualTo("state-1");
    assertThat(body.path("aspsp").path("name").asText()).isEqualTo("ING");
    assertThat(body.path("access").path("valid_until").asText()).startsWith("2027-05-20T10:00");
  }

  @Test
  void createsSessionsAndReadsBookedTransactionsAcrossPages() throws Exception {
    EnableBankingClient client = client();
    EnableBankingClient.BankSession session = client.createSession("code-1");
    assertThat(json.readTree(lastBodies.get("/sessions")).path("code").asText()).isEqualTo("code-1");
    assertThat(session.sessionId()).isEqualTo("s-1");
    assertThat(session.validUntil()).isEqualTo(Instant.parse("2027-05-20T10:00:00Z"));
    assertThat(session.accounts()).containsExactly(new EnableBankingClient.BankAccount("acc-1", "DE02500105170137075030", "Girokonto", "EUR", "Girokonto"));

    EnableBankingClient.Transactions transactions = client.transactions("acc-1", "2026-10-01");
    assertThat(transactions.pending()).isEqualTo(1);
    assertThat(transactions.booked()).containsExactly(
        new EnableBankingClient.BankTransaction("e1", "2026-11-02", new BigDecimal("-45.67"), "EUR", "REWE Markt GmbH", "Einkauf Filiale 12"),
        new EnableBankingClient.BankTransaction("e2", "2026-11-01", new BigDecimal("3200.00"), "EUR", "Arbeitgeber AG", "Gehalt"));
  }

  @Test
  void prefersTheBookedBalance() throws Exception {
    assertThat(client().balance("acc-1")).isEqualTo(new EnableBankingClient.Balance(new BigDecimal("954.33"), "EUR", "CLBD", "2026-11-02"));
  }

  @Test
  void mapsProviderErrorsToStableCodes() throws Exception {
    EnableBankingClient client = client();
    assertThatThrownBy(() -> client.sessionStatus("expired")).isInstanceOfSatisfying(ResponseStatusException.class, error -> {
      assertThat(error.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
      assertThat(error.getReason()).startsWith("BANK_EXPIRED_SESSION");
    });
  }

  @Test
  void readsPkcs1Keys() throws Exception {
    // PKCS#8 for RSA ends with an OCTET STRING holding the PKCS#1 key; unwrap it to get a PKCS#1 PEM.
    byte[] pkcs8 = keys.getPrivate().getEncoded();
    int index = 0;
    for (int i = 0; i < pkcs8.length - 4; i++) {
      if (pkcs8[i] == 0x04 && (pkcs8[i + 1] & 0xff) == 0x82 && pkcs8[i + 4] == 0x30) { index = i; break; }
    }
    int length = ((pkcs8[index + 2] & 0xff) << 8) | (pkcs8[index + 3] & 0xff);
    byte[] pkcs1 = java.util.Arrays.copyOfRange(pkcs8, index + 4, index + 4 + length);
    String pem = "-----BEGIN RSA PRIVATE KEY-----\n" + Base64.getMimeEncoder().encodeToString(pkcs1) + "\n-----END RSA PRIVATE KEY-----\n";
    assertThat(EnableBankingClient.parsePrivateKey(pem).getEncoded()).isEqualTo(pkcs8);
    assertThat(EnableBankingClient.instant("bad")).isNull();
  }
}
