package com.modulo.kit;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
class KitTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static JdbcTemplate jdbc;
  private static KitService kits;

  @BeforeAll static void migrate() throws Exception {
    var source = new SingleConnectionDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword(), true);
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    jdbc = new JdbcTemplate(source);
    jdbc.update("insert into users(id, username) values (1, 'one'), (2, 'two')");
    kits = new KitService(jdbc, new ObjectMapper(), new DataSourceTransactionManager(source), "");
  }

  @BeforeEach void clean() { jdbc.update("delete from note_property_definitions"); }

  private static String toml() throws Exception {
    return Files.readString(Path.of("src/main/resources/kits/hardware_codesign.toml"));
  }

  @Test void theFourKitsAreThere() {
    assertEquals(Set.of("hardware_codesign", "security_engagement", "deep_study_course", "music_production"),
        Set.copyOf(kits.list().stream().map(Kit::name).toList()));
  }

  @ParameterizedTest
  @CsvSource(delimiter = '|', value = {
      "version = \"1\" | version = \"1\"\\nscript = \"rm\"",
      "version = \"1\" | version = \"1\"\\n[hooks]\\nstart = \"x\"\\n[x]",
      "title = \"Measurement\" | title = \"Measurement\"\\ncommand = \"x\"",
      "kit_api = \"v1\" | kit_api = \"v2\"",
      "kit_api = \"v1\" | # none",
      "version = \"1\" | version = 1",
      "title = \"Hardware co-design\" | title = \"<script>alert(1)</script>\"",
      "\"Requirements\" | \"{{notes}}\"",
      "\"electronics-lab\" | \"https://example.test/x.js\"",
      "\"electronics-lab\" | \"electronics-parts\"",
      "workspace_kind = \"engineering\" | workspace_kind = \"admin\"",
      "type = \"date\" | type = \"formula\"",
      "options = [\"Proposed\", \"Accepted\", \"Replaced\"] | options = []"})
  void refusesWhatIsNoPlainKit(String from, String to) throws Exception {
    String good = toml(), wrong = good.replaceFirst(java.util.regex.Pattern.quote(from), java.util.regex.Matcher.quoteReplacement(to.replace("\\n", "\n")));
    assertNotEquals(good, wrong, "the case changes nothing");
    assertDoesNotThrow(() -> Kit.parse(good));
    assertThrows(Kit.Invalid.class, () -> Kit.parse(wrong));
  }

  @Test void aWrongKitInTheDirectoryStopsTheStart(@TempDir Path directory) throws Exception {
    Files.writeString(directory.resolve("mine.toml"), toml());
    var error = assertThrows(IllegalStateException.class, () -> new KitService(jdbc, new ObjectMapper(),
        new DataSourceTransactionManager(jdbc.getDataSource()), directory.toString()));
    assertTrue(error.getMessage().contains("mine.toml"), error.getMessage());
  }

  @Test void creatingAWorkspaceDefinesItsPropertiesOnceForItsOwner() {
    var first = kits.create(1, "hardware_codesign", "  Lamp ");
    assertEquals("Lamp", first.name());
    assertNotEquals(first.id(), kits.create(1, "hardware_codesign", "Lamp").id());
    assertEquals(List.of("board-revision", "decided-on", "decision-status", "folder", "measured-on", "within-limits", "workspace"),
        jdbc.queryForList("select property_key from note_property_definitions where owner_id = 1 order by 1", String.class));
    assertEquals(0, jdbc.queryForObject("select count(*) from note_property_definitions where owner_id = 2", Integer.class));
  }

  @Test void aPropertyOfAnotherTypeIsNamedAndNothingIsLeftBehind() {
    jdbc.update("insert into note_property_definitions(owner_id, property_key, title, value_type) values (1, 'measured-on', 'Mine', 'text')");
    var error = assertThrows(ResponseStatusException.class, () -> kits.create(1, "hardware_codesign", "Lamp"));
    assertEquals("PropertyDefinedDifferently:measured-on", error.getReason());
    assertEquals(1, jdbc.queryForObject("select count(*) from note_property_definitions", Integer.class));
  }

  @Test void creationTakesLessThanFiftyMilliseconds() {
    var times = new ArrayList<Long>();
    for (int i = 0; i < 40; i++) {
      jdbc.update("delete from note_property_definitions");
      long start = System.nanoTime();
      for (String name : List.of("hardware_codesign")) kits.create(1, name, "Lamp");
      times.add(System.nanoTime() - start);
    }
    Collections.sort(times);
    long median = times.get(20) / 1_000_000, p90 = times.get(36) / 1_000_000;
    System.out.println("kit creation: median " + median + " ms, p90 " + p90 + " ms");
    assertTrue(p90 < 50, "p90 " + p90 + " ms");
  }
}
