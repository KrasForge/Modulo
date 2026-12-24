package com.modulo.evidence;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.inbox.InboxFeeds;
import com.modulo.integrations.noesis.NoesisInbox;
import java.nio.file.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** Evidence cards against a real Noesis. Run by {@code scripts/inbox-upstreams-it.sh}. */
@Testcontainers
@EnabledIfEnvironmentVariable(named = "INBOX_IT_NOESIS_CLI", matches = ".+")
class EvidenceUpstreamIntegrationTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static final String CLAIM = "Acme acquired Beta in 2024.";
  @TempDir Path files;

  @Test void aRevisedSourceFlagsTheNoteAndShowsWhatItSaidBefore() throws Exception {
    var source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    var jdbc = new JdbcTemplate(source);
    jdbc.update("insert into users(id, username) values (1, 'one')");
    jdbc.update("insert into application.notes(note_id, user_id, title, content, version) values (10, 1, 'Deal', ?, 0)",
        "```noesis-evidence\nclaim: " + CLAIM + "\n```");
    var json = new ObjectMapper();
    var feeds = mock(InboxFeeds.class);
    when(feeds.reviewer()).thenReturn(Optional.of(1L));
    var evidence = new EvidenceService(jdbc, json, new DataSourceTransactionManager(source),
        new NoesisInbox(json, System.getenv("INBOX_IT_NOESIS_URL"), System.getenv("INBOX_IT_TOKEN_FILE"), "", "", ""), feeds);

    ingest(1, "Übernahme 🚀 ist fertig. Acme acquired Beta in 2024. Our reporter saw the signed contract in the land registry.");
    ingest(2, "Staff were told on Monday morning. In 2024 Acme acquired Beta. Two members of the works council confirmed it to us.");
    await(() -> evidence.check(1, CLAIM, "").verdict().equals("SUPPORTED"));
    var card = evidence.find(1, CLAIM, "").orElseThrow();
    assertEquals(2, card.effectiveOrigins());
    assertEquals(2, card.citations().size());
    assertNull(card.change());
    Path bundle = Files.writeString(files.resolve("bundle.json"), evidence.bundle(1, card.bundleSha256()));
    assertTrue(noesis("verify-bundle", bundle.toString()).contains("\"valid\": true"));

    ingest(2, "Correction. The talks between the two firms ended without a result. We regret our earlier report.");
    await(() -> {
      evidence.read(1);
      return !evidence.affected(1).isEmpty();
    });
    var affected = evidence.affected(1).get(0);
    assertEquals(10, affected.noteId());
    assertEquals("ABSTAIN", affected.change().verdict());
    var vintages = evidence.compare(1, card.bundleSha256());
    assertEquals(card.recordedAt(), vintages.fromRecordedAt());
    assertEquals(1, vintages.documents().size());
    var document = vintages.documents().get(0);
    assertEquals("paper2 changed 1 2", String.join(" ", document.sourceKey(), document.change(), "" + document.fromRevision(), "" + document.toRevision()));
    assertTrue(document.diff().stream().anyMatch(line -> line.startsWith("-Staff were told")), document.diff().toString());
    assertTrue(document.diff().stream().anyMatch(line -> line.startsWith("+Correction.")), document.diff().toString());

    assertEquals("ABSTAIN", evidence.check(1, CLAIM, "").verdict());
    assertEquals(List.of(), evidence.affected(1));
  }

  private void ingest(int number, String text) throws Exception {
    Path file = Files.writeString(files.resolve(number + ".txt"), text);
    noesis("ingest", file.toString(), "--source-key", "paper" + number, "--title", "Story " + number, "--publisher", "Paper " + number,
        "--url", "https://paper" + number + ".example/story");
  }

  private static String noesis(String... arguments) throws Exception {
    var command = new ArrayList<>(List.of(System.getenv("INBOX_IT_NOESIS_CLI")));
    command.addAll(List.of(arguments));
    var process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
    return output;
  }

  private static void await(BooleanSupplier done) throws InterruptedException {
    long end = System.nanoTime() + 30_000_000_000L;
    while (!done.getAsBoolean()) {
      assertTrue(System.nanoTime() < end, "nothing happened for 30 seconds");
      Thread.sleep(300);
    }
  }
}
