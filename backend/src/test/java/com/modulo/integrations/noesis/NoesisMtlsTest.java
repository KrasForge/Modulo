package com.modulo.integrations.noesis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.knowledge.NoesisEmbeddings;
import com.modulo.research.NoesisGateway;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsExchange;
import com.sun.net.httpserver.HttpsParameters;
import com.sun.net.httpserver.HttpsServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

/**
 * Verifies OIKOS-204 / NOESIS-3009: mutual TLS client certificate + custom CA enforcement across
 * every Noesis caller in Modulo ({@link NoesisBriefService}, {@link NoesisGateway},
 * {@link NoesisEmbeddings}, {@link NoesisIntakeBridge}, and {@link NoesisInbox}).
 */
class NoesisMtlsTest {
  @TempDir static Path pki;

  static Path caCert;
  static Path serverCert;
  static Path serverKey;
  static Path clientCert;
  static Path clientKey;
  static Path ecClientCert;
  static Path ecClientKey;
  static Path wrongCaCert;
  static Path wrongClientCert;
  static Path wrongClientKey;

  private final ObjectMapper json = new ObjectMapper();

  @BeforeAll
  static void generatePki() throws Exception {
    caCert = pki.resolve("ca.crt");
    Path caKey = pki.resolve("ca.key");
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes",
        "-keyout", caKey.toString(), "-out", caCert.toString(),
        "-days", "7", "-subj", "/CN=KrasForge Test CA");

    // Server cert with SAN=IP:127.0.0.1,DNS:localhost
    serverCert = pki.resolve("server.crt");
    serverKey = pki.resolve("server.pk8.key");
    Path serverCsr = pki.resolve("server.csr");
    Path serverExt = pki.resolve("server.ext");
    Files.writeString(serverExt, "subjectAltName=IP:127.0.0.1,DNS:localhost\nextendedKeyUsage=serverAuth\n");
    openssl("req", "-newkey", "rsa:2048", "-nodes",
        "-keyout", serverKey.toString(), "-out", serverCsr.toString(),
        "-subj", "/CN=127.0.0.1");
    openssl("x509", "-req", "-in", serverCsr.toString(),
        "-CA", caCert.toString(), "-CAkey", caKey.toString(), "-CAcreateserial",
        "-out", serverCert.toString(), "-days", "7", "-extfile", serverExt.toString());

    // RSA client cert signed by CA
    clientCert = pki.resolve("client.crt");
    clientKey = pki.resolve("client.pk8.key");
    Path clientCsr = pki.resolve("client.csr");
    Path clientExt = pki.resolve("client.ext");
    Files.writeString(clientExt, "extendedKeyUsage=clientAuth\n");
    openssl("req", "-newkey", "rsa:2048", "-nodes",
        "-keyout", clientKey.toString(), "-out", clientCsr.toString(),
        "-subj", "/CN=modulo-client");
    openssl("x509", "-req", "-in", clientCsr.toString(),
        "-CA", caCert.toString(), "-CAkey", caKey.toString(), "-CAcreateserial",
        "-out", clientCert.toString(), "-days", "7", "-extfile", clientExt.toString());

    // EC client cert signed by CA (PKCS#8)
    ecClientCert = pki.resolve("ec-client.crt");
    ecClientKey = pki.resolve("ec-client.pk8.key");
    Path ecRawKey = pki.resolve("ec-client.raw.key");
    Path ecCsr = pki.resolve("ec-client.csr");
    openssl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", ecRawKey.toString());
    openssl("pkcs8", "-topk8", "-nocrypt", "-in", ecRawKey.toString(), "-out", ecClientKey.toString());
    openssl("req", "-new", "-key", ecClientKey.toString(), "-out", ecCsr.toString(),
        "-subj", "/CN=modulo-ec-client");
    openssl("x509", "-req", "-in", ecCsr.toString(),
        "-CA", caCert.toString(), "-CAkey", caKey.toString(), "-CAcreateserial",
        "-out", ecClientCert.toString(), "-days", "7", "-extfile", clientExt.toString());

    // Unrelated CA + client cert for negative tests
    wrongCaCert = pki.resolve("wrong-ca.crt");
    Path wrongCaKey = pki.resolve("wrong-ca.key");
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes",
        "-keyout", wrongCaKey.toString(), "-out", wrongCaCert.toString(),
        "-days", "7", "-subj", "/CN=Untrusted CA");

    wrongClientCert = pki.resolve("wrong-client.crt");
    wrongClientKey = pki.resolve("wrong-client.pk8.key");
    Path wrongCsr = pki.resolve("wrong-client.csr");
    openssl("req", "-newkey", "rsa:2048", "-nodes",
        "-keyout", wrongClientKey.toString(), "-out", wrongCsr.toString(),
        "-subj", "/CN=other-client");
    openssl("x509", "-req", "-in", wrongCsr.toString(),
        "-CA", wrongCaCert.toString(), "-CAkey", wrongCaKey.toString(), "-CAcreateserial",
        "-out", wrongClientCert.toString(), "-days", "7", "-extfile", clientExt.toString());
  }

  private static void openssl(String... args) throws Exception {
    String[] command = new String[args.length + 1];
    command[0] = "openssl";
    System.arraycopy(args, 0, command, 1, args.length);
    Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    if (process.waitFor() != 0) throw new IllegalStateException("openssl failed: " + output);
  }

  private static NoesisTls.Settings validSettings() {
    return new NoesisTls.Settings(caCert.toString(), clientCert.toString(), clientKey.toString());
  }

  private static HttpsServer startMtlsServer() throws Exception {
    SSLContext serverContext = NoesisTls.sslContext("test.server",
        new NoesisTls.Settings(caCert.toString(), serverCert.toString(), serverKey.toString()));
    HttpsServer server = HttpsServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.setHttpsConfigurator(new HttpsConfigurator(serverContext) {
      @Override public void configure(HttpsParameters params) {
        SSLParameters sslParams = serverContext.getDefaultSSLParameters();
        sslParams.setNeedClientAuth(true);
        params.setSSLParameters(sslParams);
      }
    });
    return server;
  }

  private static String peerSubject(HttpsExchange exchange) throws IOException {
    X509Certificate peer = (X509Certificate) exchange.getSSLSession().getPeerCertificates()[0];
    return peer.getSubjectX500Principal().getName();
  }

  @Test
  void sslContextBuildsForValidRsaAndEcCertsAndRejectsInvalidOrMismatchedCerts() throws Exception {
    assertThat(NoesisTls.sslContext("noesis.tls", validSettings())).isNotNull();
    assertThat(NoesisTls.sslContext("noesis.tls",
        new NoesisTls.Settings(caCert.toString(), ecClientCert.toString(), ecClientKey.toString()))).isNotNull();

    // Partial configuration must fail fast, never silently drop mTLS.
    assertThatThrownBy(() -> NoesisTls.sslContext("noesis.tls", new NoesisTls.Settings(caCert.toString(), "", "")))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("noesis.tls.cert-file is required");
    assertThatThrownBy(() -> NoesisTls.sslContext("noesis.tls", new NoesisTls.Settings("", clientCert.toString(), clientKey.toString())))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("noesis.tls.ca-file is required");
    assertThatThrownBy(() -> NoesisTls.sslContext("noesis.tls", new NoesisTls.Settings(caCert.toString(), clientCert.toString(), "")))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("noesis.tls.key-file is required");

    // Mismatched private key & client certificate (RSA key B paired with cert A, and EC key paired with RSA cert).
    assertThatThrownBy(() -> NoesisTls.sslContext("noesis.tls",
        new NoesisTls.Settings(caCert.toString(), clientCert.toString(), wrongClientKey.toString())))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("does not match client certificate");
    assertThatThrownBy(() -> NoesisTls.sslContext("noesis.tls",
        new NoesisTls.Settings(caCert.toString(), clientCert.toString(), ecClientKey.toString())))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("does not match client certificate");

    // Corrupted PEM file.
    Path garbage = pki.resolve("garbage.pem");
    Files.writeString(garbage, "not-a-cert");
    assertThatThrownBy(() -> NoesisTls.sslContext("noesis.tls",
        new NoesisTls.Settings(garbage.toString(), clientCert.toString(), clientKey.toString())))
        .isInstanceOf(IllegalStateException.class);
  }

  @Test
  void plainHttpToNonLoopbackIsRefusedAcrossAllNoesisClients() throws Exception {
    Path token = pki.resolve("plain-http.token");
    Files.writeString(token, "noesis-test-token-0123456789abcdef\n");
    assertThatThrownBy(() -> new NoesisBriefService("http://noesis.internal:8000", "key", NoesisTls.Settings.NONE))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("https");
    assertThatThrownBy(() -> new NoesisGateway("http://noesis.internal:8000", "key", NoesisTls.Settings.NONE, json))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("https");
    assertThatThrownBy(() -> new NoesisEmbeddings("http://noesis.internal:8000", "key", NoesisTls.Settings.NONE, json))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("https");
    assertThatThrownBy(() -> new NoesisInbox(json, "http://noesis.internal:8000", token.toString(), "", "", ""))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("https");
  }

  @Test
  void briefGatewayAndEmbeddingsAuthenticateOverMtlsAndRefuseUntrustedPeers() throws Exception {
    AtomicReference<String> briefPeer = new AtomicReference<>();
    AtomicReference<String> gatewayPeer = new AtomicReference<>();
    AtomicReference<String> embeddingsPeer = new AtomicReference<>();
    HttpsServer server = startMtlsServer();
    server.createContext("/api/v1/kb/brief", exchange -> {
      briefPeer.set(peerSubject((HttpsExchange) exchange));
      byte[] body = "{\"data\":{\"markdown\":\"# Daily Brief\",\"meta\":{\"kept\":2}}}".getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(200, body.length);
      exchange.getResponseBody().write(body);
      exchange.close();
    });
    server.createContext("/api/v1/kb/domains", exchange -> {
      gatewayPeer.set(peerSubject((HttpsExchange) exchange));
      byte[] body = "{\"contract\":\"noesis-kb-v1\",\"data\":{\"domains\":[\"technology\"]}}".getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(200, body.length);
      exchange.getResponseBody().write(body);
      exchange.close();
    });
    server.createContext("/api/v1/embeddings", exchange -> {
      embeddingsPeer.set(peerSubject((HttpsExchange) exchange));
      String vec = Base64.getEncoder().encodeToString(new byte[] {0, 0, (byte) 0x80, 0x3f});
      byte[] body = ("{\"contract\":\"noesis-embeddings-v1\",\"model\":\"bge-m3\",\"dimensions\":1,\"vectors\":[\"" + vec + "\"]}")
          .getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(200, body.length);
      exchange.getResponseBody().write(body);
      exchange.close();
    });
    server.start();
    String baseUrl = "https://127.0.0.1:" + server.getAddress().getPort();
    try {
      NoesisBriefService brief = new NoesisBriefService(baseUrl, "nn_key", validSettings());
      NoesisBriefService.Brief result = brief.fetchBrief("technology", null);
      assertEquals("ok", result.status());
      assertEquals(2, result.itemCount());
      assertThat(briefPeer.get()).contains("CN=modulo-client");

      NoesisGateway gateway = new NoesisGateway(baseUrl, "nn_key", validSettings(), json);
      assertEquals("technology", gateway.domains().path("domains").get(0).asText());
      assertThat(gatewayPeer.get()).contains("CN=modulo-client");

      NoesisEmbeddings embeddings = new NoesisEmbeddings(baseUrl, "nn_key", validSettings(), json);
      NoesisEmbeddings.Vectors vectors = embeddings.embed(List.of("hello"));
      assertEquals("bge-m3", vectors.model());
      assertEquals(1, vectors.dimensions());
      assertThat(embeddingsPeer.get()).contains("CN=modulo-client");

      // Untrusted CA / wrong client cert must fail the mTLS handshake.
      NoesisTls.Settings untrusted = new NoesisTls.Settings(
          wrongCaCert.toString(), wrongClientCert.toString(), wrongClientKey.toString());
      assertEquals("unavailable", new NoesisBriefService(baseUrl, "nn_key", untrusted).fetchBrief("technology", null).status());
      assertThrows(ResponseStatusException.class, () -> new NoesisGateway(baseUrl, "nn_key", untrusted, json).domains());
      assertThrows(ResponseStatusException.class, () -> new NoesisEmbeddings(baseUrl, "nn_key", untrusted, json).embed(List.of("hello")));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void intakeBridgeAndReviewerInboxAuthenticateOverMtls() throws Exception {
    String userToken = "a".repeat(32);
    Path credentials = pki.resolve("intake-creds.json");
    Files.writeString(credentials, "{\"1\":{\"internal_eng\":{\"token\":\"" + userToken + "\"}}}");
    Files.setPosixFilePermissions(credentials,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));

    Path inboxToken = pki.resolve("inbox.token");
    Files.writeString(inboxToken, "noesis-inbox-token-0123456789abcdef\n");

    AtomicReference<String> intakePeer = new AtomicReference<>();
    AtomicReference<String> inboxPeer = new AtomicReference<>();
    HttpsServer server = startMtlsServer();
    server.createContext("/mcp", exchange -> {
      try {
        String subject = peerSubject((HttpsExchange) exchange);
        JsonNode req = json.readTree(exchange.getRequestBody());
        String method = req.path("method").asText();
        String auth = exchange.getRequestHeaders().getFirst("Authorization");
        if (("Bearer " + userToken).equals(auth)) intakePeer.set(subject);
        else inboxPeer.set(subject);
        if ("initialize".equals(method)) {
          exchange.getResponseHeaders().set("Mcp-Session-Id", "mtls-session-1");
          exchange.getResponseHeaders().set("Content-Type", "application/json");
          byte[] body = ("{\"jsonrpc\":\"2.0\",\"id\":" + req.path("id").asInt()
              + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}").getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        } else if ("notifications/initialized".equals(method)) {
          exchange.sendResponseHeaders(202, -1);
        } else {
          String tool = req.path("params").path("name").asText();
          String payload = "discover_intake_modes".equals(tool)
              ? "{\"contract\":\"noesis-intake-modes-v1\"}"
              : "{\"events\":[],\"cursor\":7}";
          exchange.getResponseHeaders().set("Content-Type", "application/json");
          byte[] body = ("{\"jsonrpc\":\"2.0\",\"id\":" + req.path("id").asInt()
              + ",\"result\":{\"structuredContent\":" + payload + "}}").getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        }
      } finally {
        exchange.close();
      }
    });
    server.start();
    String mcpUrl = "https://127.0.0.1:" + server.getAddress().getPort() + "/mcp";
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(json, mcpUrl, credentials.toString(), validSettings());
      JsonNode intakeResult = bridge.call(1L, "discover_intake_modes", json.createObjectNode());
      assertEquals("noesis-intake-modes-v1", intakeResult.path("contract").asText());
      assertThat(intakePeer.get()).contains("CN=modulo-client");

      NoesisInbox inbox = new NoesisInbox(json, mcpUrl, inboxToken.toString(),
          caCert.toString(), clientCert.toString(), clientKey.toString());
      var page = inbox.poll(0);
      assertEquals(7L, page.cursor());
      assertThat(inboxPeer.get()).contains("CN=modulo-client");

      // Partial mTLS settings on NoesisInbox / Upstream must fail fast.
      assertThatThrownBy(() -> McpClient.of(json, "modulo.inbox.noesis",
          new McpClient.Settings(mcpUrl, inboxToken.toString(), "", clientCert.toString(), clientKey.toString())))
          .isInstanceOf(IllegalStateException.class).hasMessageContaining("ca-file is required");

      // Untrusted CA must fail on intake bridge.
      NoesisTls.Settings untrusted = new NoesisTls.Settings(
          wrongCaCert.toString(), wrongClientCert.toString(), wrongClientKey.toString());
      NoesisIntakeBridge badBridge = new NoesisIntakeBridge(json, mcpUrl, credentials.toString(), untrusted);
      assertEquals("NOESIS_UNAVAILABLE", assertThrows(NoesisIntakeBridge.BridgeException.class,
          () -> badBridge.call(1L, "discover_intake_modes", json.createObjectNode())).code());
    } finally {
      server.stop(0);
    }
  }
}
