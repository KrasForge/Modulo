package com.modulo.integrations.praxis;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.migration.SchemaMigrationTool;
import java.util.List;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
class PraxisSubmissionsTest {
  @Container static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));

  @Test void theListSaysWhichTaskARunIsForAndWhetherItGoesOn() {
    SchemaMigrationTool.flyway(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword()).migrate();
    var jdbc = new JdbcTemplate(new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword()));
    jdbc.update("INSERT INTO users(id, username) VALUES (7, 'seven'), (8, 'eight')");
    var submissions = new PraxisSubmissions(jdbc);
    submissions.record(7, "p-1", "task:para:a%3Ab:0f", "o", "harness", false);
    submissions.record(7, "p-2", "modulo-0f", "o", "harness", false);
    submissions.record(8, "p-3", "task:todo:td-1:0f", "o", "harness", false);
    jdbc.update("INSERT INTO praxis_stream_cursors(owner_id, process_id, on_behalf_of) VALUES (7, 'p-1', 'user-7'), (7, 'p-2', 'user-7')");
    jdbc.update("UPDATE praxis_stream_cursors SET state='finished' WHERE process_id='p-2'");
    var listed = submissions.list(7);
    assertEquals(List.of("p-2", "p-1"), listed.stream().map(item -> item.get("processId")).toList());
    assertEquals("para:a%3Ab", listed.get(1).get("task"));
    assertEquals(true, listed.get(1).get("active"));
    assertNull(listed.get(0).get("task"));
    assertEquals(false, listed.get(0).get("active"));
  }
}
