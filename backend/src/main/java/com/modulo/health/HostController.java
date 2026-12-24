package com.modulo.health;

import com.sun.management.OperatingSystemMXBean;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** How busy the machine is, for the status in the navigation. Signed-in accounts only; no names, no addresses. */
@RestController
@RequestMapping("/api/host")
public class HostController {
  private static final Pattern AVAILABLE = Pattern.compile("(?m)^MemAvailable:\\s+(\\d+) kB$");
  private static final Pattern TOTAL = Pattern.compile("(?m)^MemTotal:\\s+(\\d+) kB$");
  private final String profile;
  private final Path meminfo;

  public HostController(@Value("${modulo.profile:compact}") String profile, @Value("${modulo.host.meminfo:/proc/meminfo}") Path meminfo) {
    this.profile = profile;
    this.meminfo = meminfo;
  }

  /** {@code load} is null where the system does not tell. */
  public record Host(String profile, int processors, Double load, long memoryTotalBytes, long memoryAvailableBytes) {}

  @GetMapping
  public Host host() {
    OperatingSystemMXBean system = (OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean();
    double load = system.getSystemLoadAverage();
    long total = system.getTotalMemorySize();
    // The JVM counts memory that holds cached files as used; Linux knows how much of it can be had.
    long available = system.getFreeMemorySize();
    try {
      String text = Files.readString(meminfo);
      Matcher free = AVAILABLE.matcher(text);
      Matcher all = TOTAL.matcher(text);
      // A container with a limit of its own has less than the machine: then the JVM's numbers count.
      if (free.find() && all.find() && Long.parseLong(all.group(1)) * 1024 == total) available = Long.parseLong(free.group(1)) * 1024;
    } catch (IOException notLinux) {
      // Keep the JVM's number.
    }
    return new Host(profile, system.getAvailableProcessors(), load < 0 ? null : load, total, available);
  }
}
