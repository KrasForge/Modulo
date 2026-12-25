package com.modulo.integrations.noesis;

import com.modulo.integrations.praxis.PraxisCredentials;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import java.util.Collection;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.TrustManagerFactory;

/**
 * Shared mutual-TLS configuration for every Modulo caller talking to Noesis (OIKOS-204 / NOESIS-3009).
 *
 * <p>Enforces three invariants across daily brief, research gateway, embeddings, intake bridge, and
 * reviewer inbox clients:
 *
 * <ul>
 *   <li>Plain {@code http://} is allowed only to loopback addresses; every remote endpoint must use
 *       {@code https://}.
 *   <li>Partial mTLS configuration (e.g. a CA file without client cert/key, or a client cert without
 *       a CA file) fails fast at startup rather than silently degrading.
 *   <li>Configured client certificates and PKCS#8 private keys are cryptographically verified to match
 *       before any request is sent, trusting only the configured CA bundle.
 * </ul>
 */
public final class NoesisTls {
  private static final Pattern PEM = Pattern.compile(
      "-----BEGIN ([A-Z ]+)-----\\s*([A-Za-z0-9+/=\\s]+?)\\s*-----END \\1-----");

  private NoesisTls() {}

  /** File paths for the custom CA bundle, client certificate chain, and unencrypted PKCS#8 private key. */
  public record Settings(String caFile, String certFile, String keyFile) {
    public static final Settings NONE = new Settings("", "", "");

    public Settings {
      caFile = caFile == null ? "" : caFile.strip();
      certFile = certFile == null ? "" : certFile.strip();
      keyFile = keyFile == null ? "" : keyFile.strip();
    }

    public boolean isEmpty() {
      return caFile.isEmpty() && certFile.isEmpty() && keyFile.isEmpty();
    }

    public boolean isComplete() {
      return !caFile.isEmpty() && !certFile.isEmpty() && !keyFile.isEmpty();
    }
  }

  /**
   * Validate an endpoint URL: {@code https://}, or {@code http://} only to a loopback host
   * ({@code localhost}, {@code 127.0.0.1}, {@code ::1}). Never performs DNS resolution.
   */
  public static URI validateEndpoint(String prefix, String rawUrl) {
    if (rawUrl == null || rawUrl.isBlank()) return null;
    URI uri;
    try {
      uri = URI.create(rawUrl.strip());
    } catch (IllegalArgumentException error) {
      throw new IllegalStateException(prefix + ": invalid URL", error);
    }
    if (uri.getHost() == null || uri.getRawUserInfo() != null || uri.getRawFragment() != null) {
      throw new IllegalStateException(prefix + ": URL must specify a host without userinfo or fragment");
    }
    if ("http".equals(uri.getScheme())) {
      if (!isLoopback(uri.getHost())) {
        throw new IllegalStateException(prefix + ": URL must use https unless it targets loopback");
      }
    } else if (!"https".equals(uri.getScheme())) {
      throw new IllegalStateException(prefix + ": URL must use https");
    }
    return uri;
  }

  /**
   * Configure an {@link HttpClient.Builder} with redirect refusal, HTTP/1.1, endpoint scheme checks,
   * and mutual TLS when {@code settings} are configured.
   */
  public static HttpClient.Builder configure(
      HttpClient.Builder builder, String prefix, URI endpoint, Settings settings) {
    Settings tls = settings == null ? Settings.NONE : settings;
    if (endpoint != null) validateEndpoint(prefix, endpoint.toString());
    builder.followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1);
    if (!tls.isEmpty()) {
      SSLContext context = sslContext(prefix, tls);
      SSLParameters parameters = new SSLParameters();
      parameters.setProtocols(new String[] {"TLSv1.3", "TLSv1.2"});
      parameters.setEndpointIdentificationAlgorithm("HTTPS");
      builder.sslContext(context).sslParameters(parameters);
    }
    return builder;
  }

  /**
   * Build a TLS 1.2+ {@link SSLContext} that trusts only {@code settings.caFile()} and presents the
   * client certificate chain and private key from {@code settings.certFile()} / {@code settings.keyFile()}.
   * Fails immediately if any file is missing, expired, malformed, or if the private key does not match
   * the leaf client certificate.
   */
  public static SSLContext sslContext(String prefix, Settings settings) {
    Settings tls = settings == null ? Settings.NONE : settings;
    if (tls.caFile().isEmpty()) throw new IllegalStateException(prefix + ".ca-file is required for mTLS");
    if (tls.certFile().isEmpty()) throw new IllegalStateException(prefix + ".cert-file is required for mTLS");
    if (tls.keyFile().isEmpty()) throw new IllegalStateException(prefix + ".key-file is required for mTLS");
    try {
      Collection<? extends Certificate> anchors = certificates(read(tls.caFile(), prefix + ".ca-file"));
      Collection<? extends Certificate> chain = certificates(read(tls.certFile(), prefix + ".cert-file"));
      PrivateKey key = privateKey(read(tls.keyFile(), prefix + ".key-file"), prefix);
      if (anchors.isEmpty() || chain.isEmpty()) {
        throw new IllegalStateException(prefix + ": the CA and client certificate files must contain a certificate");
      }
      Certificate leaf = chain.iterator().next();
      verifyKeyMatchesCertificate(key, leaf.getPublicKey(), prefix);

      // Delegate standard PKCS#12 truststore/keystore assembly to PraxisCredentials for consistency.
      return PraxisCredentials.sslContext(prefix, tls.caFile(), tls.certFile(), tls.keyFile());
    } catch (IllegalStateException error) {
      throw error;
    } catch (GeneralSecurityException | IOException error) {
      throw new IllegalStateException(prefix + ": the TLS files are invalid: " + error.getMessage(), error);
    }
  }

  private static String read(String file, String property) throws IOException {
    if (file == null || file.isBlank()) throw new IllegalStateException(property + " is required for mTLS");
    return Files.readString(Path.of(file), StandardCharsets.US_ASCII);
  }

  private static Collection<? extends Certificate> certificates(String pem) throws GeneralSecurityException {
    Collection<? extends Certificate> certificates = CertificateFactory.getInstance("X.509")
        .generateCertificates(new ByteArrayInputStream(pem.getBytes(StandardCharsets.US_ASCII)));
    for (Certificate certificate : certificates) ((X509Certificate) certificate).checkValidity();
    return certificates;
  }

  private static PrivateKey privateKey(String pem, String prefix) throws GeneralSecurityException {
    Matcher block = PEM.matcher(pem);
    if (!block.find()) throw new IllegalStateException(prefix + ": client key is not PEM");
    String type = block.group(1);
    if (!"PRIVATE KEY".equals(type)) {
      throw new IllegalStateException(prefix + ": client key must be unencrypted PKCS#8 (BEGIN PRIVATE KEY)");
    }
    byte[] der = Base64.getMimeDecoder().decode(block.group(2));
    for (Map.Entry<String, String> algorithm : Map.of("RSA", "RSA", "EC", "EC", "Ed25519", "Ed25519").entrySet()) {
      try {
        return KeyFactory.getInstance(algorithm.getValue()).generatePrivate(new PKCS8EncodedKeySpec(der));
      } catch (GeneralSecurityException ignored) {
        // try next supported key algorithm
      }
    }
    throw new IllegalStateException(prefix + ": client key algorithm is not supported (RSA, EC or Ed25519)");
  }

  private static void verifyKeyMatchesCertificate(PrivateKey privateKey, PublicKey publicKey, String prefix)
      throws GeneralSecurityException {
    String signatureAlgorithm = switch (privateKey.getAlgorithm()) {
      case "RSA" -> "SHA256withRSA";
      case "EC" -> "SHA256withECDSA";
      case "EdDSA", "Ed25519" -> "Ed25519";
      default -> throw new IllegalStateException(prefix + ": unsupported client key algorithm " + privateKey.getAlgorithm());
    };
    if (!keysCompatible(privateKey.getAlgorithm(), publicKey.getAlgorithm())) {
      throw new IllegalStateException(prefix + ": client private key does not match client certificate");
    }
    byte[] challenge = new byte[32];
    new SecureRandom().nextBytes(challenge);
    Signature signer = Signature.getInstance(signatureAlgorithm);
    signer.initSign(privateKey);
    signer.update(challenge);
    byte[] signed = signer.sign();

    Signature verifier = Signature.getInstance(signatureAlgorithm);
    verifier.initVerify(publicKey);
    verifier.update(challenge);
    if (!verifier.verify(signed)) {
      throw new IllegalStateException(prefix + ": client private key does not match client certificate");
    }
  }

  private static boolean keysCompatible(String privateAlg, String publicAlg) {
    if (privateAlg.equalsIgnoreCase(publicAlg)) return true;
    return ("Ed25519".equalsIgnoreCase(privateAlg) || "EdDSA".equalsIgnoreCase(privateAlg))
        && ("Ed25519".equalsIgnoreCase(publicAlg) || "EdDSA".equalsIgnoreCase(publicAlg));
  }

  private static boolean isLoopback(String host) {
    if ("localhost".equalsIgnoreCase(host)) return true;
    String literal = host.startsWith("[") && host.endsWith("]") ? host.substring(1, host.length() - 1) : host;
    if (!literal.matches("[0-9.]+|[0-9A-Fa-f:]+")) return false;
    try {
      return InetAddress.getByName(literal).isLoopbackAddress();
    } catch (UnknownHostException error) {
      return false;
    }
  }
}
