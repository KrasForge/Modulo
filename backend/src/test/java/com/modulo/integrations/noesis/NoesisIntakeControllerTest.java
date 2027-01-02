package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Map;
import java.util.Optional;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataRetrievalFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.mock.web.MockHttpServletRequest;

class NoesisIntakeControllerTest {
  private final ObjectMapper json = new ObjectMapper();
  private final AuthenticatedUserService users = mock(AuthenticatedUserService.class);
  private final NoesisIntakeBridge bridge = mock(NoesisIntakeBridge.class);

  private MockHttpServletRequest requestWithEnclave(String... enclaves) {
    MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/integrations/noesis/intake/preflight");
    for (String enclave : enclaves) {
      req.addHeader(NoesisIntakeController.ENCLAVE_HEADER, enclave);
    }
    return req;
  }

  // enclave-bridge-preflight/REQ-029
  // enclave-bridge-preflight/REQ-031
  @Test
  void preflightIgnoresNamespaceOverrideAndResolvesValidatedSessionEnclave() throws Exception {
    NoesisIntakeController controller = new NoesisIntakeController(
        users,
        bridge,
        json,
        userId -> Optional.of(new NoesisIntakeController.SessionEnclave("personal_vault", "7")));
    when(bridge.configured()).thenReturn(true);
    when(users.requireUserId()).thenReturn(7L);
    when(bridge.resolveJwtEnclave()).thenReturn("personal_vault");
    JsonNode unified = json.readTree(
        "{\"available\":true,\"contract\":\"noesis-intake-preflight-v2\","
            + "\"enclave\":\"personal_vault\",\"namespace\":\"personal_vault\","
            + "\"readiness\":{\"contract\":\"noesis-intake-readiness-v1\","
            + "\"source_mode\":\"noesis_v2_engine\",\"enabled_feed_subscription_count\":0,"
            + "\"modes\":[{\"mode\":\"Maintenance\",\"native_start_possible\":true,"
            + "\"complete_journey_ready\":false,\"blockers\":[\"Impact pending\"]}]},"
            + "\"sessions\":[{\"session_id\":\"s-1\",\"status\":\"active\"}]}");
    when(bridge.preflight(eq(7L), eq("personal_vault"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenReturn(unified);

    var response = controller.preflight("internal_eng", requestWithEnclave("personal_vault"));
    assertEquals(HttpStatus.OK, response.getStatusCode());
    JsonNode body = (JsonNode) response.getBody();
    assertTrue(body.path("available").asBoolean());
    assertEquals("personal_vault", body.path("enclave").asText());
    assertEquals("noesis-intake-preflight-v2", body.path("contract").asText());
    assertEquals(1, body.path("sessions").size());
    verify(bridge).preflight(eq(7L), eq("personal_vault"), eq(NoesisIntakeBridge.V2_MODE_SLUGS));

    // Omitted header still resolves from validated PostgreSQL enclave, ignoring ?namespace=research
    NoesisIntakeController airgapController = new NoesisIntakeController(
        users,
        bridge,
        json,
        userId -> Optional.of(new NoesisIntakeController.SessionEnclave("engagement_airgap", "*")));
    when(bridge.resolveJwtEnclave()).thenReturn(null);
    when(bridge.preflight(eq(7L), eq("engagement_airgap"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenReturn(unified);
    var airgapRes = airgapController.preflight("research", new MockHttpServletRequest());
    assertEquals(HttpStatus.OK, airgapRes.getStatusCode());
    verify(bridge).preflight(eq(7L), eq("engagement_airgap"), eq(NoesisIntakeBridge.V2_MODE_SLUGS));

    // POST /call also passes validated active enclave from session state
    MockHttpServletRequest callReq = new MockHttpServletRequest("POST", "/api/integrations/noesis/intake/call");
    callReq.addHeader(NoesisIntakeController.ENCLAVE_HEADER, "engagement_airgap");
    callReq.setContent("{\"tool\":\"discover_intake_modes\",\"arguments\":{}}".getBytes(StandardCharsets.UTF_8));
    when(bridge.call(eq(7L), eq("engagement_airgap"), eq("discover_intake_modes"), any(JsonNode.class)))
        .thenReturn(json.readTree("{\"ok\":true}"));
    var callRes = airgapController.call(callReq);
    assertEquals(HttpStatus.OK, callRes.getStatusCode());
    verify(bridge).call(eq(7L), eq("engagement_airgap"), eq("discover_intake_modes"), any(JsonNode.class));
  }

  // enclave-bridge-preflight/REQ-029
  @Test
  void preflightRejectsInvalidMismatchedAndUnavailableEnclaveSession() throws Exception {
    when(bridge.configured()).thenReturn(true);
    when(users.requireUserId()).thenReturn(7L);
    when(bridge.resolveJwtEnclave()).thenReturn(null);
    when(bridge.resolveServerEnclave()).thenReturn("internal_eng");

    NoesisIntakeController pgInternal = new NoesisIntakeController(
        users,
        bridge,
        json,
        userId -> Optional.of(new NoesisIntakeController.SessionEnclave("internal_eng", "7")));

    // Invalid header value
    var invalid = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> pgInternal.preflight("research", requestWithEnclave("research")));
    assertEquals(HttpStatus.FORBIDDEN, invalid.status());
    assertEquals("NOESIS_ENCLAVE_INVALID", invalid.code());

    // Blank header value
    var blank = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> pgInternal.preflight(null, requestWithEnclave("   ")));
    assertEquals(HttpStatus.FORBIDDEN, blank.status());
    assertEquals("NOESIS_ENCLAVE_INVALID", blank.code());

    // Conflicting duplicate headers
    var dup = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> pgInternal.preflight(null, requestWithEnclave("internal_eng", "personal_vault")));
    assertEquals(HttpStatus.FORBIDDEN, dup.status());
    assertEquals("NOESIS_ENCLAVE_INVALID", dup.code());

    // Duplicate identical headers are allowed
    when(bridge.preflight(eq(7L), eq("internal_eng"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenReturn(json.readTree("{\"available\":true}"));
    assertEquals(HttpStatus.OK,
        pgInternal.preflight(null, requestWithEnclave("internal_eng", "INTERNAL_ENG")).getStatusCode());

    // Header disagrees with PostgreSQL
    var mismatch = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> pgInternal.preflight(null, requestWithEnclave("personal_vault")));
    assertEquals(HttpStatus.FORBIDDEN, mismatch.status());
    assertEquals("NOESIS_ENCLAVE_MISMATCH", mismatch.code());

    // JWT claim disagrees with PostgreSQL
    when(bridge.resolveJwtEnclave()).thenReturn("pdk_nda_airgap");
    var jwtPgMismatch = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> pgInternal.preflight(null, new MockHttpServletRequest()));
    assertEquals(HttpStatus.FORBIDDEN, jwtPgMismatch.status());
    assertEquals("NOESIS_ENCLAVE_MISMATCH", jwtPgMismatch.code());

    // PG owner differs from authenticated userId
    NoesisIntakeController wrongOwner = new NoesisIntakeController(
        users,
        bridge,
        json,
        userId -> Optional.of(new NoesisIntakeController.SessionEnclave("internal_eng", "99")));
    when(bridge.resolveJwtEnclave()).thenReturn(null);
    var ownerMismatch = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> wrongOwner.preflight(null, requestWithEnclave("internal_eng")));
    assertEquals(HttpStatus.FORBIDDEN, ownerMismatch.status());
    assertEquals("NOESIS_ENCLAVE_MISMATCH", ownerMismatch.code());

    // Empty PG rejects header attempting escalation above JWT or server default
    NoesisIntakeController emptyPg = new NoesisIntakeController(
        users, bridge, json, userId -> Optional.empty());
    when(bridge.resolveJwtEnclave()).thenReturn("internal_eng");
    var jwtHdrMismatch = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> emptyPg.preflight(null, requestWithEnclave("personal_vault")));
    assertEquals(HttpStatus.FORBIDDEN, jwtHdrMismatch.status());
    assertEquals("NOESIS_ENCLAVE_MISMATCH", jwtHdrMismatch.code());
    assertEquals("internal_eng", emptyPg.resolveActiveEnclave(7L, requestWithEnclave("internal_eng")));

    when(bridge.resolveJwtEnclave()).thenReturn(null);
    var defHdrMismatch = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> emptyPg.preflight(null, requestWithEnclave("personal_vault")));
    assertEquals(HttpStatus.FORBIDDEN, defHdrMismatch.status());
    assertEquals("NOESIS_ENCLAVE_MISMATCH", defHdrMismatch.code());
    assertEquals("internal_eng", emptyPg.resolveActiveEnclave(7L, requestWithEnclave("internal_eng")));
    assertEquals("internal_eng", emptyPg.resolveActiveEnclave(7L, null));

    // PostgreSQL row with invalid enclave fails closed
    NoesisIntakeController badPg = new NoesisIntakeController(
        users,
        bridge,
        json,
        userId -> Optional.of(new NoesisIntakeController.SessionEnclave("bogus_tier", "7")));
    var badPgErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> badPg.preflight(null, new MockHttpServletRequest()));
    assertEquals(HttpStatus.FORBIDDEN, badPgErr.status());
    assertEquals("NOESIS_ENCLAVE_INVALID", badPgErr.code());
  }

  // enclave-bridge-preflight/REQ-029
  @Test
  @SuppressWarnings("unchecked")
  void jdbcSessionStoreCrossChecksPostgresAndFailsClosedOnErrors() throws Exception {
    assertEquals(null, NoesisIntakeController.jdbcSessionStore(null));

    // Mock JdbcTemplate with no DataSource (queries directly)
    JdbcTemplate mockJdbc = mock(JdbcTemplate.class);
    when(mockJdbc.getDataSource()).thenReturn(null);
    when(mockJdbc.query(anyString(), any(ResultSetExtractor.class))).thenAnswer(inv -> {
      ResultSetExtractor<Optional<NoesisIntakeController.SessionEnclave>> ext = inv.getArgument(1);
      ResultSet rs = mock(ResultSet.class);
      when(rs.next()).thenReturn(true);
      when(rs.getString(1)).thenReturn("pdk_nda_airgap");
      when(rs.getString(2)).thenReturn("7");
      return ext.extractData(rs);
    });
    var loaded = NoesisIntakeController.jdbcSessionStore(mockJdbc).loadCurrent(7L);
    assertTrue(loaded.isPresent());
    assertEquals("pdk_nda_airgap", loaded.get().enclave());
    assertEquals("7", loaded.get().ownerId());

    // Empty / blank row returns Optional.empty()
    when(mockJdbc.query(anyString(), any(ResultSetExtractor.class))).thenAnswer(inv -> {
      ResultSetExtractor<Optional<NoesisIntakeController.SessionEnclave>> ext = inv.getArgument(1);
      ResultSet rs = mock(ResultSet.class);
      when(rs.next()).thenReturn(true);
      when(rs.getString(1)).thenReturn(null);
      when(rs.getString(2)).thenReturn("  ");
      return ext.extractData(rs);
    });
    assertTrue(NoesisIntakeController.jdbcSessionStore(mockJdbc).loadCurrent(7L).isEmpty());

    // DataAccessException fails closed with 503
    when(mockJdbc.query(anyString(), any(ResultSetExtractor.class)))
        .thenThrow(new DataRetrievalFailureException("db down"));
    var dbErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeController.jdbcSessionStore(mockJdbc).loadCurrent(7L));
    assertEquals(HttpStatus.SERVICE_UNAVAILABLE, dbErr.status());
    assertEquals("NOESIS_ENCLAVE_STORE_UNAVAILABLE", dbErr.code());

    // Non-PostgreSQL DataSource skips GUC query
    DataSource h2Ds = mock(DataSource.class);
    Connection h2Conn = mock(Connection.class);
    DatabaseMetaData h2Meta = mock(DatabaseMetaData.class);
    when(h2Ds.getConnection()).thenReturn(h2Conn);
    when(h2Conn.getMetaData()).thenReturn(h2Meta);
    when(h2Meta.getDatabaseProductName()).thenReturn("H2");
    JdbcTemplate h2Jdbc = mock(JdbcTemplate.class);
    when(h2Jdbc.getDataSource()).thenReturn(h2Ds);
    assertTrue(NoesisIntakeController.jdbcSessionStore(h2Jdbc).loadCurrent(7L).isEmpty());

    // SQLException checking metadata fails closed with 503
    DataSource brokenDs = mock(DataSource.class);
    when(brokenDs.getConnection()).thenThrow(new SQLException("boom"));
    JdbcTemplate brokenJdbc = mock(JdbcTemplate.class);
    when(brokenJdbc.getDataSource()).thenReturn(brokenDs);
    var sqlErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeController.jdbcSessionStore(brokenJdbc).loadCurrent(7L));
    assertEquals(HttpStatus.SERVICE_UNAVAILABLE, sqlErr.status());
    assertEquals("NOESIS_ENCLAVE_STORE_UNAVAILABLE", sqlErr.code());
  }

  // enclave-bridge-preflight/REQ-031
  @Test
  void preflightPropagatesFailClosedCredentialErrorsAndHandlesUpstreamErrors() throws Exception {
    NoesisIntakeController controller = new NoesisIntakeController(users, bridge, json);
    when(bridge.configured()).thenReturn(false);
    @SuppressWarnings("unchecked")
    var unconfigured = (Map<String, Object>) controller.preflight("research", new MockHttpServletRequest()).getBody();
    assertFalse((Boolean) unconfigured.get("available"));
    assertEquals("NOESIS_NOT_CONFIGURED", unconfigured.get("reason"));

    when(bridge.configured()).thenReturn(true);
    when(users.requireUserId()).thenReturn(7L);
    when(bridge.resolveServerEnclave()).thenReturn("internal_eng");

    // 403 / 503 fail closed with exact status codes
    when(bridge.preflight(eq(7L), eq("internal_eng"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenThrow(new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED"));
    var scopeErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> controller.preflight("research", new MockHttpServletRequest()));
    assertEquals(HttpStatus.FORBIDDEN, scopeErr.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", controller.error(scopeErr).getBody().code());

    when(bridge.preflight(eq(7L), eq("internal_eng"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenThrow(new NoesisIntakeBridge.BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_INSECURE"));
    var permErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> controller.preflight("research", new MockHttpServletRequest()));
    assertEquals(HttpStatus.SERVICE_UNAVAILABLE, permErr.status());

    // Upstream 502 returns graceful unavailable payload
    when(bridge.preflight(eq(7L), eq("internal_eng"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenThrow(new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_UNAVAILABLE"));
    @SuppressWarnings("unchecked")
    var degraded = (Map<String, Object>) controller.preflight("research", new MockHttpServletRequest()).getBody();
    assertEquals(false, degraded.get("available"));
    assertEquals("NOESIS_UNAVAILABLE", degraded.get("reason"));

    // Denied JSON payload passes through without leaking discovery
    when(bridge.preflight(eq(7L), eq("internal_eng"), eq(NoesisIntakeBridge.V2_MODE_SLUGS)))
        .thenReturn(json.readTree("{\"available\":false,\"reason\":\"unauthorized\"}"));
    JsonNode denied = (JsonNode) controller.preflight("private", new MockHttpServletRequest()).getBody();
    assertEquals(false, denied.path("available").asBoolean());
    assertEquals("unauthorized", denied.path("reason").asText());
  }
}
