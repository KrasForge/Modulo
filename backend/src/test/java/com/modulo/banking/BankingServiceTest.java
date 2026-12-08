package com.modulo.banking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.modulo.security.AuthenticatedUserService;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/** Ownership, one-time state and consent length for bank connections. */
@Testcontainers
class BankingServiceTest {
  @Container
  static final PostgreSQLContainer<?> database = new PostgreSQLContainer<>(org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));

  static DriverManagerDataSource source;
  JdbcTemplate jdbc;
  AuthenticatedUserService users;
  EnableBankingClient bank;
  BankingService service;

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
  }

  @BeforeEach
  void setup() {
    jdbc = new JdbcTemplate(source);
    jdbc.execute("TRUNCATE users CASCADE");
    jdbc.update("INSERT INTO users(id,username) VALUES(1,'one'),(2,'two')");
    users = mock(AuthenticatedUserService.class);
    bank = mock(EnableBankingClient.class);
    when(users.requireUserId()).thenReturn(1L);
    when(bank.aspsps("DE")).thenReturn(List.of(Map.of("name", "ING", "country", "DE", "logo", "", "beta", false, "maximumConsentValidity", Duration.ofDays(90).getSeconds())));
    when(bank.startAuth(anyString(), anyString(), any(), anyString())).thenReturn(new EnableBankingClient.StartedAuth("https://bank/approve", "a1"));
    when(bank.createSession("code")).thenReturn(new EnableBankingClient.BankSession("s-1", "ING", "DE", Instant.parse("2027-02-01T00:00:00Z"),
        List.of(new EnableBankingClient.BankAccount("acc-1", "DE02", "Girokonto", "EUR", ""))));
    service = new BankingService(jdbc, users, bank);
  }

  private String start() {
    return (String) service.startAuth("ING", "de", 365).get("state");
  }

  @Test
  void clampsConsentToTheBanksMaximum() {
    Map<String, Object> started = service.startAuth("ING", "DE", 365);
    Instant until = Instant.parse((String) started.get("validUntil"));
    assertThat(until).isBefore(Instant.now().plus(Duration.ofDays(90)));
    assertThat(until).isAfter(Instant.now().plus(Duration.ofDays(89)));
    verify(bank).startAuth(eq("ING"), eq("DE"), eq(until), eq((String) started.get("state")));
    assertThatThrownBy(() -> service.startAuth("Unknown Bank", "DE", 30)).isInstanceOfSatisfying(ResponseStatusException.class,
        error -> assertThat(error.getReason()).isEqualTo("ASPSP_NOT_FOUND"));
  }

  @Test
  void redeemsACodeOnlyOnceAndOnlyForTheUserWhoStarted() {
    String state = start();
    when(users.requireUserId()).thenReturn(2L);
    assertThatThrownBy(() -> service.completeAuth("code", state)).isInstanceOfSatisfying(ResponseStatusException.class,
        error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    verify(bank, never()).createSession(anyString());

    when(users.requireUserId()).thenReturn(1L);
    Map<String, Object> session = service.completeAuth("code", state);
    assertThat(session.get("sessionId")).isEqualTo("s-1");
    assertThat(session.get("accounts")).asList().hasSize(1);
    assertThatThrownBy(() -> service.completeAuth("code", state)).isInstanceOf(ResponseStatusException.class);
    assertThat(service.sessions()).singleElement().satisfies(item -> {
      assertThat(item.get("accountUids")).isEqualTo(List.of("acc-1"));
      assertThat(item.get("validUntil")).isEqualTo("2027-02-01T00:00:00Z");
    });
  }

  @Test
  void expiredStatesAreRejected() {
    String state = start();
    jdbc.update("UPDATE bank_auth_requests SET created_at = now() - interval '2 hours'");
    assertThatThrownBy(() -> service.completeAuth("code", state)).isInstanceOfSatisfying(ResponseStatusException.class,
        error -> assertThat(error.getReason()).isEqualTo("BANK_AUTH_STATE_UNKNOWN_OR_EXPIRED"));
  }

  @Test
  void accountsAreOnlyReadableByTheirOwner() {
    service.completeAuth("code", start());
    when(bank.transactions("acc-1", "2026-10-01")).thenReturn(new EnableBankingClient.Transactions(
        List.of(new EnableBankingClient.BankTransaction("e1", "2026-11-02", new BigDecimal("-45.67"), "EUR", "REWE", "Einkauf")), 2));
    Map<String, Object> result = service.transactions("acc-1", "2026-10-01");
    assertThat(result.get("pending")).isEqualTo(2);
    assertThat(result.get("transactions")).asList().singleElement().isEqualTo(Map.of(
        "entryReference", "e1", "date", "2026-11-02", "amount", new BigDecimal("-45.67"), "currency", "EUR", "counterparty", "REWE", "purpose", "Einkauf"));

    when(users.requireUserId()).thenReturn(2L);
    assertThatThrownBy(() -> service.transactions("acc-1", "2026-10-01")).isInstanceOfSatisfying(ResponseStatusException.class,
        error -> assertThat(error.getReason()).isEqualTo("BANK_ACCOUNT_NOT_FOUND"));
    assertThatThrownBy(() -> service.balance("acc-1")).isInstanceOf(ResponseStatusException.class);
    assertThatThrownBy(() -> service.deleteSession("s-1")).isInstanceOf(ResponseStatusException.class);
    assertThat(service.sessions()).isEmpty();
  }

  @Test
  void deletingForgetsTheSessionEvenWhenTheProviderAlreadyExpiredIt() {
    service.completeAuth("code", start());
    org.mockito.Mockito.doThrow(new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "BANK_EXPIRED_SESSION")).when(bank).deleteSession("s-1");
    service.deleteSession("s-1");
    assertThat(service.sessions()).isEmpty();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM bank_session_accounts", Integer.class)).isZero();
  }

  @Test
  void rejectsBadInput() {
    assertThatThrownBy(() -> service.transactions("acc-1", "yesterday")).isInstanceOf(ResponseStatusException.class);
    assertThatThrownBy(() -> service.aspsps("Germany")).isInstanceOf(ResponseStatusException.class);
  }
}
