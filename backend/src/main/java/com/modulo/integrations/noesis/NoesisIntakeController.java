package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import java.io.IOException;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import jakarta.servlet.http.HttpServletRequest;
import javax.sql.DataSource;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Signed-in Modulo facade for the supported Noesis intake MCP tools. */
@RestController
@RequestMapping("/api/integrations/noesis/intake")
@PreAuthorize("isAuthenticated()")
public class NoesisIntakeController {
  public static final String ENCLAVE_HEADER = "X-Modulo-Enclave";

  private static final String SESSION_ENCLAVE_SQL =
      "select nullif(current_setting('modulo.active_enclave', true), ''), "
          + "nullif(current_setting('app.current_owner', true), '')";

  private final AuthenticatedUserService users;
  private final NoesisIntakeBridge bridge;
  private final ObjectMapper json;
  private final EnclaveSessionStore enclaveSessionStore;

  @Autowired
  public NoesisIntakeController(
      AuthenticatedUserService users,
      NoesisIntakeBridge bridge,
      ObjectMapper json,
      ObjectProvider<JdbcTemplate> jdbcProvider) {
    this(users, bridge, json, jdbcSessionStore(jdbcProvider.getIfAvailable()));
  }

  public NoesisIntakeController(
      AuthenticatedUserService users, NoesisIntakeBridge bridge, ObjectMapper json) {
    this(users, bridge, json, (EnclaveSessionStore) null);
  }

  public NoesisIntakeController(
      AuthenticatedUserService users,
      NoesisIntakeBridge bridge,
      ObjectMapper json,
      EnclaveSessionStore enclaveSessionStore) {
    this.users = users;
    this.bridge = bridge;
    this.json = json;
    this.enclaveSessionStore = enclaveSessionStore;
  }

  public record Call(String tool, JsonNode arguments) {}
  public record BridgeError(String code) {}
  public record SessionEnclave(String enclave, String ownerId) {
    public SessionEnclave(String enclave) {
      this(enclave, null);
    }
  }

  @FunctionalInterface
  public interface EnclaveSessionStore {
    Optional<SessionEnclave> loadCurrent(long userId);
  }

  static EnclaveSessionStore jdbcSessionStore(JdbcTemplate jdbc) {
    if (jdbc == null) {
      return null;
    }
    return userId -> {
      if (!isPostgreSql(jdbc)) {
        return Optional.empty();
      }
      try {
        ResultSetExtractor<Optional<SessionEnclave>> extractor = rs -> {
          if (!rs.next()) {
            return Optional.empty();
          }
          String activeEnclave = rs.getString(1);
          String currentOwner = rs.getString(2);
          boolean hasEnclave = activeEnclave != null && !activeEnclave.isBlank();
          boolean hasOwner = currentOwner != null && !currentOwner.isBlank();
          if (!hasEnclave && !hasOwner) {
            return Optional.empty();
          }
          return Optional.of(new SessionEnclave(
              hasEnclave ? activeEnclave : null,
              hasOwner ? currentOwner : null));
        };
        return jdbc.query(SESSION_ENCLAVE_SQL, extractor);
      } catch (DataAccessException error) {
        throw new NoesisIntakeBridge.BridgeException(
            HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_ENCLAVE_STORE_UNAVAILABLE");
      }
    };
  }

  private static boolean isPostgreSql(JdbcTemplate jdbc) {
    DataSource dataSource = jdbc.getDataSource();
    if (dataSource == null) {
      return true;
    }
    try (Connection connection = dataSource.getConnection()) {
      String productName = connection.getMetaData().getDatabaseProductName();
      return productName != null && productName.toLowerCase(Locale.ROOT).contains("postgresql");
    } catch (SQLException error) {
      throw new NoesisIntakeBridge.BridgeException(
          HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_ENCLAVE_STORE_UNAVAILABLE");
    }
  }

  /**
   * Resolves the active enclave strictly from validated server session state
   * ({@code X-Modulo-Enclave} cross-checked against PostgreSQL and trusted JWT claims).
   * Unvalidated query parameter overrides such as {@code ?namespace=} are ignored.
   */
  public String resolveActiveEnclave(long userId, HttpServletRequest request) {
    String headerEnclave = extractHeaderEnclave(request);
    String rawJwtEnclave = bridge.resolveJwtEnclave();
    String jwtEnclave = rawJwtEnclave == null ? null : NoesisIntakeBridge.normalizeEnclave(rawJwtEnclave);

    Optional<SessionEnclave> pgSession =
        enclaveSessionStore == null ? Optional.empty() : enclaveSessionStore.loadCurrent(userId);

    if (pgSession.isPresent()) {
      SessionEnclave session = pgSession.get();
      if (session.ownerId() != null
          && !session.ownerId().isBlank()
          && !"*".equals(session.ownerId())
          && !Long.toString(userId).equals(session.ownerId())) {
        throw new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
      }
      if (session.enclave() != null && !session.enclave().isBlank()) {
        String pgEnclave = NoesisIntakeBridge.normalizeEnclave(session.enclave());
        if (headerEnclave != null && !headerEnclave.equals(pgEnclave)) {
          throw new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
        }
        if (jwtEnclave != null && !jwtEnclave.equals(pgEnclave)) {
          throw new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
        }
        return pgEnclave;
      }
    }

    if (headerEnclave != null) {
      if (jwtEnclave != null) {
        if (!headerEnclave.equals(jwtEnclave)) {
          throw new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
        }
        return headerEnclave;
      }
      String serverDefault = NoesisIntakeBridge.normalizeEnclave(bridge.resolveServerEnclave());
      if (!headerEnclave.equals(serverDefault)) {
        throw new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
      }
      return headerEnclave;
    }

    return jwtEnclave != null
        ? jwtEnclave
        : NoesisIntakeBridge.normalizeEnclave(bridge.resolveServerEnclave());
  }

  private static String extractHeaderEnclave(HttpServletRequest request) {
    if (request == null) {
      return null;
    }
    Enumeration<String> values = request.getHeaders(ENCLAVE_HEADER);
    if (values == null) {
      return null;
    }
    List<String> list = Collections.list(values);
    if (list.isEmpty()) {
      return null;
    }
    String normalized = null;
    for (String value : list) {
      String candidate = NoesisIntakeBridge.normalizeEnclave(value);
      if (normalized == null) {
        normalized = candidate;
      } else if (!normalized.equals(candidate)) {
        throw new NoesisIntakeBridge.BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_INVALID");
      }
    }
    return normalized;
  }

  @GetMapping("/preflight")
  public ResponseEntity<?> preflight(
      @RequestParam(required = false) String namespace,
      HttpServletRequest request) {
    if (!bridge.configured()) {
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", false, "reason", "NOESIS_NOT_CONFIGURED"));
    }
    long userId = users.requireUserId();
    // Unvalidated ?namespace= overrides are intentionally ignored; active enclave comes from session state.
    String activeEnclave = resolveActiveEnclave(userId, request);
    try {
      JsonNode result = bridge.preflight(userId, activeEnclave, NoesisIntakeBridge.V2_MODE_SLUGS);
      return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    } catch (NoesisIntakeBridge.BridgeException error) {
      if (error.status() == HttpStatus.FORBIDDEN || error.status() == HttpStatus.SERVICE_UNAVAILABLE) {
        throw error;
      }
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", false, "reason", error.code()));
    }
  }

  @PostMapping("/call")
  public ResponseEntity<JsonNode> call(HttpServletRequest input) throws IOException {
    byte[] bytes = input.getInputStream().readNBytes(262_145);
    if (bytes.length > 262_144) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.PAYLOAD_TOO_LARGE, "NOESIS_CALL_TOO_LARGE");
    }
    Call request;
    try { request = json.readValue(bytes, Call.class); }
    catch (IOException error) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CALL_INVALID");
    }
    if (request == null || request.tool() == null) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CALL_INVALID");
    }
    long userId = users.requireUserId();
    String activeEnclave = resolveActiveEnclave(userId, input);
    JsonNode result = bridge.call(userId, activeEnclave, request.tool(), request.arguments());
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
  }

  @ExceptionHandler(NoesisIntakeBridge.BridgeException.class)
  public ResponseEntity<BridgeError> error(NoesisIntakeBridge.BridgeException error) {
    return ResponseEntity.status(error.status()).cacheControl(CacheControl.noStore())
        .body(new BridgeError(error.code()));
  }
}
