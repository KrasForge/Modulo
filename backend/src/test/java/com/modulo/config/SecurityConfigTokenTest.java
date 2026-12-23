package com.modulo.config;

import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.test.util.ReflectionTestUtils;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The production decoder against a provider that serves standard discovery and a key set. */
class SecurityConfigTokenTest {
    private static HttpServer provider;
    private static RSAKey key;
    private static String issuer;

    @BeforeAll
    static void startProvider() throws Exception {
        key = new RSAKeyGenerator(2048).keyID("main").generate();
        provider = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        issuer = "http://127.0.0.1:" + provider.getAddress().getPort() + "/auth";
        serve("/auth/.well-known/openid-configuration", "{\"issuer\":\"" + issuer + "\",\"jwks_uri\":\"" + issuer
            + "/jwks.json\",\"subject_types_supported\":[\"public\"]}");
        serve("/auth/jwks.json", new JWKSet(key.toPublicJWK()).toString());
        provider.start();
    }

    @AfterAll
    static void stopProvider() {
        provider.stop(0);
    }

    private static void serve(String path, String json) {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        provider.createContext(path, exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
    }

    /** Discovery from the issuer, or a key address of its own. */
    private static JwtDecoder decoder(boolean discovery, String audience) {
        SecurityConfig config = new SecurityConfig();
        ReflectionTestUtils.setField(config, "jwkSetUri", discovery ? "" : issuer + "/jwks.json");
        ReflectionTestUtils.setField(config, "oidcIssuerUri", issuer);
        ReflectionTestUtils.setField(config, "springIssuerUri", "");
        ReflectionTestUtils.setField(config, "audience", audience);
        return config.jwtDecoder();
    }

    private static String token(String type, String from, Instant expires, String... audience) throws Exception {
        SignedJWT jwt = new SignedJWT(
            new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("main").type(type == null ? null : new JOSEObjectType(type)).build(),
            new JWTClaimsSet.Builder().issuer(from).subject("owner").audience(List.of(audience))
                .issueTime(Date.from(expires.minusSeconds(600))).expirationTime(Date.from(expires))
                .claim("groups", List.of("admin", "plugin-reviewer")).build());
        jwt.sign(new RSASSASigner(key));
        return jwt.serialize();
    }

    private static Instant later() {
        return Instant.now().plusSeconds(300);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void acceptsPlainAndRfc9068AccessTokens(boolean discovery) throws Exception {
        JwtDecoder decoder = decoder(discovery, "modulo-api");
        for (String type : new String[] {null, "JWT", "at+jwt"}) {
            assertThat(decoder.decode(token(type, issuer, later(), "modulo-api")).getSubject()).isEqualTo("owner");
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void rejectsTokensForOtherApplicationsIssuersTypesAndTimes(boolean discovery) throws Exception {
        JwtDecoder decoder = decoder(discovery, "modulo-api");
        for (String rejected : List.of(
                token("at+jwt", issuer, later(), "grafana"),
                token("at+jwt", issuer, later()),
                token("at+jwt", "https://evil.example", later(), "modulo-api"),
                token("logout+jwt", issuer, later(), "modulo-api"),
                token("at+jwt", issuer, Instant.now().minusSeconds(300), "modulo-api"))) {
            assertThatThrownBy(() -> decoder.decode(rejected)).isInstanceOf(JwtException.class);
        }
    }

    @Test
    void groupsBecomeRoles() throws Exception {
        assertThat(SecurityConfig.groupRoles(decoder(true, "modulo-api").decode(token("at+jwt", issuer, later(), "modulo-api"))))
            .extracting(GrantedAuthority::getAuthority).containsExactly("ROLE_ADMIN", "ROLE_PLUGIN-REVIEWER");
    }
}
