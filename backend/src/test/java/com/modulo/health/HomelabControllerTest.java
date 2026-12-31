package com.modulo.health;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.security.access.prepost.PreAuthorize;

class HomelabControllerTest {
  @TempDir Path dir;

  private HomelabController controller() {
    return new HomelabController(dir.resolve("status.json"), dir.resolve("requests/backup-drill"), new ObjectMapper());
  }

  @Test
  void onlyAdministratorsMayAsk() {
    assertThat(HomelabController.class.getAnnotation(PreAuthorize.class).value()).isEqualTo("hasRole('ADMIN')");
  }

  @Test
  void passesOnWhatTheHostWroteAndInventsNothing() throws Exception {
    assertThat(controller().status().getStatusCode().value()).isEqualTo(404);
    Files.writeString(dir.resolve("status.json"), "{\"schema\":\"oikos.homelab-v1\",\"mesh\":null,\"slices\":[]}");
    var answer = controller().status();
    assertThat(answer.getStatusCode().value()).isEqualTo(200);
    assertThat(((JsonNode) answer.getBody()).get("mesh").isNull()).isTrue();
    for (String wrong : new String[] {"", "{", "{\"schema\":\"other\"}"}) {
      Files.writeString(dir.resolve("status.json"), wrong);
      assertThat(controller().status().getStatusCode().value()).as(wrong).isEqualTo(502);
    }
  }

  @Test
  void aDrillIsOneEmptyFileHoweverOftenItIsAsked() throws Exception {
    assertThat(controller().drill().getBody()).isEqualTo(Map.of("code", "homelab_not_connected"));
    Files.createDirectory(dir.resolve("requests"));
    assertThat(controller().drill().getStatusCode().value()).isEqualTo(202);
    assertThat(controller().drill().getStatusCode().value()).isEqualTo(202);
    assertThat(dir.resolve("requests/backup-drill")).isEmptyFile();
  }
}
