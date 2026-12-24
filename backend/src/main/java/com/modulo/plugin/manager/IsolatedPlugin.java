package com.modulo.plugin.manager;

import com.google.protobuf.ByteString;
import com.modulo.plugin.api.*;
import com.modulo.plugin.event.EventEnvelopeCodec;
import com.modulo.plugin.event.PluginEvent;
import com.modulo.plugin.worker.PluginWorker;
import com.modulo.util.LogSanitizer;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import io.grpc.netty.shaded.io.netty.channel.nio.NioEventLoopGroup;
import io.grpc.netty.shaded.io.netty.channel.socket.nio.NioDomainSocketChannel;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.UnixDomainSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * A JAR plugin in a process of its own (#45). The process has no network, no environment, no files
 * but the Java runtime, Modulo's own classes and the JAR, and a hard limit on its memory. It cannot
 * see other processes. It answers the contract of EXTERNAL plugins on a Unix socket.
 *
 * <p>If it crashes, takes too much memory or does not answer in time, it is killed with everything it
 * started. It stays down until somebody starts it again. Without a sandbox no plugin is started.
 */
public class IsolatedPlugin extends ExternalPluginProxy implements PluginEventHandler {
  /** {@code memoryMb} is for the whole process, not for the Java heap alone. */
  public record Limits(int memoryMb, int callSeconds, int startSeconds) {
    public Limits {
      if (memoryMb < 256 || callSeconds < 1 || startSeconds < 1) throw new IllegalArgumentException("modulo.plugins.isolation: at least 256 MB and one second");
    }
  }

  private static final Logger log = LoggerFactory.getLogger(IsolatedPlugin.class);
  private static final int WAITING_EVENTS = 256, WATCH_MS = 100, OUTPUT = 4096;
  private static final NioEventLoopGroup IO = new NioEventLoopGroup(1, daemon("plugin-io"));
  /** bwrap ends its process when the THREAD that started it ends, so that has to be one that stays. */
  private static final ExecutorService LAUNCHER = Executors.newSingleThreadExecutor(daemon("plugin-launcher"));

  private final Path plugin;
  private final Path directory;
  private final Limits limits;
  private final ThreadPoolExecutor events = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(WAITING_EVENTS), daemon("plugin-events"), new ThreadPoolExecutor.DiscardPolicy());
  private volatile Consumer<String> onDeath = reason -> {};
  private volatile Map<String, Object> config = Map.of();
  private volatile Running running;
  private volatile String deathReason;

  /** One run of the process. */
  private static final class Running {
    final Process process;
    final byte[] output = new byte[OUTPUT];
    int written;
    volatile String killedFor;
    volatile boolean stopped;
    Running(Process process) { this.process = process; }

    synchronized void keep(byte[] bytes, int count) {
      for (int n = 0; n < count; n++) output[written++ % OUTPUT] = bytes[n];
    }

    synchronized String lastOutput() {
      int start = Math.max(0, written - OUTPUT);
      byte[] last = new byte[written - start];
      for (int n = 0; n < last.length; n++) last[n] = output[(start + n) % OUTPUT];
      String text = new String(last, StandardCharsets.UTF_8).strip();
      return text.substring(Math.max(0, text.length() - 600));
    }

    void kill(String reason) {
      if (killedFor == null) killedFor = reason;
      process.descendants().forEach(ProcessHandle::destroyForcibly);
      process.destroyForcibly();
    }
  }

  /** Starts the plugin's process and reads who it is. */
  public static IsolatedPlugin launch(Path plugin, Limits limits) throws PluginException {
    Path directory;
    try {
      directory = Files.createTempDirectory("modulo-plugin-");
    } catch (IOException failure) {
      throw new PluginException("No directory for the plugin's socket", failure);
    }
    var isolated = new IsolatedPlugin(plugin.toAbsolutePath().normalize(), directory, limits);
    try {
      isolated.run();
      return isolated;
    } catch (PluginException | RuntimeException failure) {
      isolated.close();
      throw failure;
    }
  }

  private IsolatedPlugin(Path plugin, Path directory, Limits limits) {
    super(plugin.getFileName().toString(), NettyChannelBuilder.forAddress(UnixDomainSocketAddress.of(directory.resolve("socket")))
        .eventLoopGroup(IO).channelType(NioDomainSocketChannel.class, UnixDomainSocketAddress.class).usePlaintext()
        .maxInboundMessageSize(4 << 20).build());
    this.plugin = plugin;
    this.directory = directory;
    this.limits = limits;
  }

  /** Called once each time the process ends without having been told to. */
  void onDeath(Consumer<String> listener) { onDeath = listener; }

  Path getPath() { return plugin; }

  /** The process as the system sees it, for tests. */
  Optional<ProcessHandle> process() { return Optional.ofNullable(running).map(one -> one.process.toHandle()).filter(ProcessHandle::isAlive); }

  private synchronized void run() throws PluginException {
    deathReason = null;
    Path socket = directory.resolve("socket");
    Running now;
    try {
      clear();
      List<String> command = command();
      now = new Running(LAUNCHER.submit(() -> {
        var builder = new ProcessBuilder(command).directory(directory.toFile()).redirectErrorStream(true);
        builder.environment().clear();
        builder.environment().put("PATH", "/usr/bin:/bin");
        Process process = builder.start();
        process.getOutputStream().close();
        return process;
      }).get());
    } catch (IOException | ExecutionException failure) {
      throw new PluginException("The plugin's sandbox did not start. It needs bubblewrap, prlimit, choom and nice: " + failure.getMessage(), failure);
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      throw new PluginException("Interrupted while a plugin started", interrupted);
    }
    running = now;
    daemon("plugin-output").newThread(() -> drain(now)).start();
    daemon("plugin-watch").newThread(() -> watch(now)).start();
    long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(limits.startSeconds());
    while (!accepts(socket)) {
      if (!now.process.isAlive()) throw new PluginException("The plugin did not start: " + now.lastOutput());
      if (System.nanoTime() > end) {
        now.kill("it did not start in " + limits.startSeconds() + " seconds");
        throw new PluginException("The plugin did not start in " + limits.startSeconds() + " seconds");
      }
      pause();
    }
    attach();
  }

  /** The file is there a moment before the plugin listens, and a call in between would be refused. */
  static boolean accepts(Path socket) {
    if (!Files.exists(socket)) return false;
    try (var probe = java.nio.channels.SocketChannel.open(UnixDomainSocketAddress.of(socket))) {
      return probe.isConnected();
    } catch (IOException notYet) {
      return false;
    }
  }

  private static void pause() {
    try {
      Thread.sleep(20);
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
    }
  }

  private static void drain(Running now) {
    byte[] bytes = new byte[8192];
    try (InputStream output = now.process.getInputStream()) {
      for (int count; (count = output.read(bytes)) >= 0;) now.keep(bytes, count);
    } catch (IOException ended) {
      // The process is gone, and watch() reports that.
    }
  }

  private void watch(Running now) {
    try {
      while (!now.process.waitFor(WATCH_MS, TimeUnit.MILLISECONDS)) {
        // The kernel limits the private memory of each process. This adds up all of them, with shared memory.
        long used = memoryMb(now.process);
        if (used > limits.memoryMb()) now.kill("it used " + used + " MB of memory, and " + limits.memoryMb() + " are allowed");
        if (strangeFiles()) now.kill("it wrote files next to its socket");
      }
    } catch (InterruptedException interrupted) {
      now.kill("Modulo is stopping");
    }
    if (now.stopped || running != now) return;
    int code = now.process.exitValue();
    String reason = now.killedFor != null ? now.killedFor : code == 3 ? "it had no memory left (" + limits.memoryMb() + " MB are allowed)" : "it ended with code " + code;
    deathReason = reason;
    log.warn("Plugin {} was stopped: {}. Its last output: {}", LogSanitizer.sanitize(getInfo().getName()), reason, LogSanitizer.sanitize(now.lastOutput()));
    onDeath.accept(reason);
  }

  /** Empties the directory of the socket. The process that could write there has ended. */
  private void clear() throws IOException {
    try (Stream<Path> files = Files.walk(directory)) {
      for (Path file : files.sorted(Comparator.reverseOrder()).toList()) if (!file.equals(directory)) Files.delete(file);
    }
  }

  private boolean strangeFiles() {
    try (Stream<Path> files = Files.list(directory)) {
      return files.anyMatch(file -> !file.endsWith("socket"));
    } catch (IOException gone) {
      return false;
    }
  }

  private static long memoryMb(Process process) {
    return Stream.concat(Stream.of(process.toHandle()), process.descendants()).mapToLong(one -> {
      try (Stream<String> lines = Files.lines(Path.of("/proc", Long.toString(one.pid()), "status"))) {
        return lines.filter(line -> line.startsWith("RssAnon:") || line.startsWith("RssShmem:"))
            .mapToLong(line -> Long.parseLong(line.replaceAll("\\D", ""))).sum();
      } catch (IOException | java.io.UncheckedIOException ended) {
        return 0;
      }
    }).sum() / 1024;
  }

  private List<String> command() {
    String java = System.getProperty("java.home");
    // Half for the heap; the rest is for classes, compiled code, stacks and buffers.
    int heap = limits.memoryMb() / 2;
    // Where other processes are killed for a lack of memory, this one goes first; and it gets the processor last.
    List<String> command = new ArrayList<>(List.of("nice", "-n", "10", "choom", "-n", "1000", "--",
        "bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL", "--clearenv", "--hostname", "plugin",
        "--proc", "/proc", "--dev", "/dev", "--size", "33554432", "--tmpfs", "/tmp")); // first, because a JAR may be below /tmp
    for (String system : List.of("/usr", "/lib", "/lib64", "/bin", "/etc/ld.so.cache", java)) command.addAll(List.of("--ro-bind-try", system, system));
    // Java of a distribution keeps its settings in /etc and has links to them; without them it does not start.
    try {
      String settings = Path.of(java, "conf", "security", "java.security").toRealPath().getParent().getParent().toString();
      command.addAll(List.of("--ro-bind", settings, settings));
    } catch (IOException none) {
      log.debug("Java has no separate settings: {}", none.getMessage());
    }
    List<String> classpath = Stream.of(System.getProperty("java.class.path").split(File.pathSeparator))
        .filter(entry -> !entry.isBlank()).map(entry -> Path.of(entry).toAbsolutePath().normalize().toString()).filter(entry -> Files.exists(Path.of(entry))).toList();
    for (String entry : classpath) command.addAll(List.of("--ro-bind", entry, entry));
    String jar = plugin.toString();
    command.addAll(List.of("--ro-bind", jar, jar,
        "--bind", directory.toString(), "/run/plugin", "--remount-ro", "/dev", "--remount-ro", "/", "--chdir", "/",
        "prlimit", "--data=" + ((long) limits.memoryMb() << 20), "--fsize=16777216", "--nofile=1024", "--nproc=256", "--core=0",
        java + "/bin/java", "-Xmx" + heap + "m", "-Xss512k", "-XX:MaxMetaspaceSize=" + heap / 2 + "m", "-XX:MaxDirectMemorySize=16m",
        "-XX:ReservedCodeCacheSize=32m", "-XX:TieredStopAtLevel=1", "-XX:+UseSerialGC", "-XX:+ExitOnOutOfMemoryError",
        "-XX:-CreateCoredumpOnCrash", "-XX:-UsePerfData"));
    if (classpath.size() == 1 && classpath.get(0).endsWith(".jar")) { // the packaged application, with its libraries inside
      command.addAll(List.of("-Dloader.main=" + PluginWorker.class.getName(), "-cp", classpath.get(0), "org.springframework.boot.loader.launch.PropertiesLauncher"));
    } else {
      command.addAll(List.of("-cp", String.join(File.pathSeparator, classpath), PluginWorker.class.getName()));
    }
    command.addAll(List.of(jar, "/run/plugin/socket"));
    return command;
  }

  @Override public PluginInfo getInfo() {
    PluginInfo info = super.getInfo();
    return new PluginInfo(info.getName(), info.getVersion(), info.getDescription(), info.getAuthor(), PluginType.INTERNAL, PluginRuntime.JAR);
  }

  @Override public void initialize(Map<String, Object> newConfig) throws PluginException {
    config = newConfig == null ? Map.of() : Map.copyOf(newConfig);
    super.initialize(config);
  }

  /** Starts the process again if it is not running. */
  @Override public void start() throws PluginException {
    if (process().isEmpty()) {
      run();
      super.initialize(config);
    }
    super.start();
  }

  @Override public void stop() throws PluginException {
    Running now = running;
    if (now == null) return;
    if (now.process.isAlive()) super.stop();
    now.stopped = true;
    now.kill("stopped");
  }

  @Override public HealthCheck healthCheck() {
    return process().isPresent() ? super.healthCheck() : HealthCheck.unhealthy(deathReason == null ? "stopped" : deathReason);
  }

  /** Never waits: a slow plugin must not hold up the request that caused the event. */
  @Override public void handleEvent(PluginEvent event) {
    if (process().isEmpty()) return;
    byte[] envelope = EventEnvelopeCodec.toJsonBytes(EventEnvelopeCodec.encode(event, EventEnvelopeCodec.ORIGIN_CORE));
    events.execute(() -> deliver(envelope));
  }

  @Override void onUnanswered(Status status) {
    if (status.getCode() == Status.Code.DEADLINE_EXCEEDED && running != null) running.kill("it did not answer in time");
  }

  private void deliver(byte[] envelope) {
    try {
      execute(PluginWorker.EVENT, Map.of(), ByteString.copyFrom(envelope), limits.callSeconds());
    } catch (StatusRuntimeException failure) {
      onUnanswered(failure.getStatus());
      log.warn("Plugin {} did not handle an event: {}", LogSanitizer.sanitize(getInfo().getName()), failure.getStatus().getCode());
    }
  }

  @Override public void close() {
    events.shutdownNow();
    Running now = running;
    if (now != null) {
      now.stopped = true;
      now.kill("closed");
    }
    super.close();
    try {
      if (now != null) now.process.waitFor(2, TimeUnit.SECONDS);
      clear();
      Files.deleteIfExists(directory);
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
    } catch (IOException | java.io.UncheckedIOException left) {
      log.warn("The directory of a plugin was not deleted: {}", left.toString());
    }
  }

  private static ThreadFactory daemon(String name) {
    return task -> {
      Thread thread = new Thread(task, name);
      thread.setDaemon(true);
      return thread;
    };
  }
}
