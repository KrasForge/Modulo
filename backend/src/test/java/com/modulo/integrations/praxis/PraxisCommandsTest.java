package com.modulo.integrations.praxis;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.blueprint.approval.ApprovalSigningService;
import com.modulo.blueprint.interpreter.BlueprintInterpreterService;
import com.modulo.events.DomainEvents;
import com.modulo.note.NoteService;
import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** #63: a message of a workflow is done once, for the owner of its process, and completely or not at all. */
@Testcontainers
class PraxisCommandsTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static DriverManagerDataSource source;
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final PraxisClient praxis = mock(PraxisClient.class);
  private final BlueprintInterpreterService steps = mock(BlueprintInterpreterService.class);
  private final ObjectMapper json = new ObjectMapper();
  private final List<String> seen = new CopyOnWriteArrayList<>();
  private PraxisCommands commands;

  @BeforeAll static void migrate() {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
  }

  @BeforeEach void setUp() {
    jdbc.update("delete from praxis_commands");
    jdbc.update("delete from praxis_submissions");
    jdbc.update("delete from praxis_trigger_owners");
    jdbc.update("insert into praxis_submissions(owner_id, process_id, idempotency_key, objective, executor, publish_requested) values (2, 'p-2', 'k', 'o', 'local', false)");
    when(steps.runCommand(anyString(), any(), any(), anyLong())).thenAnswer(call -> {
      seen.add(SecurityContextHolder.getContext().getAuthentication().getName() + " " + call.getArgument(0) + " " + call.getArgument(2));
      return Map.of("valid", false, "text", "hello");
    });
    var users = mock(UserRepository.class);
    for (long id : new long[] {1, 2}) {
      User user = new User();
      user.setUsername(id == 1 ? "one" : "two");
      when(users.findById(id)).thenReturn(Optional.of(user));
    }
    @SuppressWarnings("unchecked") ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(praxis);
    var events = new DomainEvents(jdbc, json, mock(ApprovalSigningService.class), false);
    commands = new PraxisCommands(jdbc, new DataSourceTransactionManager(source), clients, steps, mock(NoteService.class), users, events, json);
  }

  private static String message(String... each) {
    return "{\"format\":\"modulo.commands.v1\",\"commands\":[" + String.join(",", each) + "]}";
  }

  private static final String VIES = "{\"id\":\"v\",\"run\":\"action.vies.check\",\"inputs\":{\"vatId\":\"DE1\"}}";

  private void refused(int status, String code, Runnable action) {
    var error = assertThrows(PraxisException.class, action::run);
    assertEquals(status + " " + code, error.status() + " " + error.code());
  }

  @Test void aRepeatedMessageIsDoneOnceForTheOwnerOfTheProcess() {
    commands.run("a", "modulo/commands", "p-2", message(VIES));
    commands.run("a", "modulo/commands", "p-2", message(VIES));
    assertEquals(List.of("two action.vies.check {vatId=DE1}"), seen);
    assertTrue(commands.done("a"));
    assertFalse(commands.done("b"));
    refused(409, "key_used_for_something_else", () -> commands.run("a", "modulo/commands", "p-2", message(VIES.replace("DE1", "DE2"))));
  }

  @Test void ofTwoAtTheSameTimeOneDoesTheWork() throws Exception {
    var pool = Executors.newFixedThreadPool(8);
    var failed = new AtomicInteger();
    var start = new CountDownLatch(1);
    for (int i = 0; i < 8; i++) pool.submit(() -> {
      try {
        start.await();
        commands.run("same", "modulo/commands", "p-2", message(VIES));
      } catch (Exception error) {
        failed.incrementAndGet();
      }
    });
    start.countDown();
    pool.shutdown();
    assertTrue(pool.awaitTermination(30, TimeUnit.SECONDS));
    assertEquals(0, failed.get());
    assertEquals(1, seen.size());
  }

  @Test void whatFailsLeavesNothingBehindAndCanComeAgain() {
    when(steps.runCommand(eq("action.note.anchor"), any(), any(), anyLong())).thenThrow(new IllegalStateException("BLOCKCHAIN_FAILURE"));
    assertThrows(IllegalStateException.class, () -> commands.run("a", "modulo/commands", "p-2", message(VIES, "{\"id\":\"x\",\"run\":\"action.note.anchor\"}")));
    assertFalse(commands.done("a"));
    commands.run("a", "modulo/commands", "p-2", message(VIES));
    assertTrue(commands.done("a"));
  }

  @Test void conditionsAndValuesComeFromCommandsBefore() {
    commands.run("a", "modulo/commands", "p-2", message(VIES,
        "{\"id\":\"yes\",\"run\":\"action.note.create\",\"when\":[{\"from\":\"v\",\"output\":\"valid\",\"equals\":true}]}",
        "{\"id\":\"no\",\"run\":\"action.note.create\",\"inputs\":{\"title\":{\"from\":\"v\",\"output\":\"text\"}},\"when\":[{\"from\":\"v\",\"output\":\"valid\",\"differs\":true}]}",
        "{\"id\":\"after\",\"run\":\"action.tag.add\",\"when\":[{\"from\":\"yes\",\"output\":\"text\",\"equals\":\"hello\"}]}"));
    assertEquals(List.of("two action.vies.check {vatId=DE1}", "two action.note.create {title=hello}"), seen);
  }

  @Test void onlyTheClosedListRuns() {
    for (String code : List.of("action.code.execute", "action.wasm.execute", "action.ai.summarize", "action.plugin.x"))
      refused(422, "unknown_command", () -> commands.run("a", "modulo/commands", "p-2", message("{\"id\":\"x\",\"run\":\"" + code + "\"}")));
    refused(422, "unknown_command", () -> commands.run("a", "modulo/commands", "p-2", message("{\"id\":\"x\",\"run\":\"action.harness.triage\",\"config\":{\"mode\":\"praxis\"}}")));
    refused(422, "unknown_reference", () -> commands.run("a", "modulo/commands", "p-2", message("{\"id\":\"x\",\"run\":\"action.note.create\",\"inputs\":{\"title\":{\"from\":\"x\",\"output\":\"text\"}}}")));
    refused(422, "unknown_destination", () -> commands.run("a", "someone/else", "p-2", message(VIES)));
    refused(422, "invalid_commands", () -> commands.run("a", "modulo/commands", "p-2", "[]"));
    refused(422, "note_not_found", () -> commands.run("a", "modulo/commands", "p-2", message("{\"id\":\"x\",\"run\":\"action.tag.add\",\"inputs\":{\"note\":{\"note_id\":5}}}")));
    assertEquals(List.of(), seen);
  }

  @Test void praxisSaysWhoseProcessItIs() {
    jdbc.update("insert into praxis_trigger_owners(owner_id) values (1), (2)");
    when(praxis.inspect("new", "user-1")).thenThrow(new PraxisException(404, "process_not_found"));
    commands.run("a", "modulo/commands", "new", message(VIES));
    assertEquals(List.of("two action.vies.check {vatId=DE1}"), seen);
    when(praxis.inspect(eq("strange"), anyString())).thenThrow(new PraxisException(404, "process_not_found"));
    refused(403, "unknown_process", () -> commands.run("b", "modulo/commands", "strange", message(VIES)));
    when(praxis.inspect(eq("later"), anyString())).thenThrow(new PraxisException("praxis_unavailable", null));
    refused(0, "praxis_unavailable", () -> commands.run("c", "modulo/commands", "later", message(VIES)));
  }

  @Test void theRouteNeedsItsOwnToken(@TempDir Path place) throws Exception {
    var file = Files.writeString(place.resolve("token"), "a-token-of-the-adapter\n");
    var message = new PraxisCommandController.Message("modulo/commands", message(VIES), "a", "p-2");
    refused(404, "not_found", () -> new PraxisCommandController(commands, "").deliver("Bearer x", message));
    var open = new PraxisCommandController(commands, file.toString());
    refused(403, "forbidden", () -> open.deliver(null, message));
    refused(403, "forbidden", () -> open.deliver("Bearer wrong", message));
    refused(404, "message_not_found", () -> open.look("Bearer a-token-of-the-adapter", "a"));
    open.deliver("Bearer a-token-of-the-adapter", message);
    assertEquals(Map.of("id", "a", "delivered", true), open.look("Bearer a-token-of-the-adapter", "a").getBody());
  }
}
