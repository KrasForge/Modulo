package com.modulo.health;

import static org.assertj.core.api.Assertions.assertThat;

import com.modulo.health.HostController.Host;
import com.sun.management.OperatingSystemMXBean;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class HostControllerTest {
  private static final long TOTAL = ((OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean()).getTotalMemorySize();
  @TempDir Path dir;

  private Host host(long totalKb) throws Exception {
    Path meminfo = Files.writeString(dir.resolve("meminfo"), "MemTotal:       " + totalKb + " kB\nMemFree:        1 kB\nMemAvailable:   2048 kB\n");
    return new HostController("oikos", meminfo).host();
  }

  @Test
  void countsCachedFilesAsAvailable() throws Exception {
    Host host = host(TOTAL / 1024);
    assertThat(host.profile()).isEqualTo("oikos");
    assertThat(host.processors()).isPositive();
    assertThat(host.memoryTotalBytes()).isEqualTo(TOTAL);
    if (TOTAL % 1024 == 0) assertThat(host.memoryAvailableBytes()).isEqualTo(2048L * 1024);
  }

  @Test
  void aContainerWithALimitDoesNotReportTheMachine() throws Exception {
    assertThat(host(TOTAL / 1024 + 4096).memoryAvailableBytes()).isNotEqualTo(2048L * 1024).isPositive();
  }

  @Test
  void worksWithoutMeminfo() {
    assertThat(new HostController("compact", dir.resolve("missing")).host().memoryAvailableBytes()).isPositive();
  }
}
