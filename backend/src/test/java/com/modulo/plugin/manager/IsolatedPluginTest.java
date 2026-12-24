package com.modulo.plugin.manager;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.mock;

import com.modulo.plugin.api.PluginException;
import com.modulo.plugin.event.PluginEventBus;
import com.modulo.plugin.registry.PluginRegistry;
import java.io.IOException;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.jar.*;
import java.util.stream.Stream;
import javax.tools.ToolProvider;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;

/** #45: hostile JARs in a real sandbox. An event ({@code system.probe}) tells the plugin what to do. */
class IsolatedPluginTest {
  static final String SOURCE = """
      import com.modulo.plugin.api.*;
      import com.modulo.plugin.event.PluginEvent;
      import java.nio.file.*;
      import java.util.*;
      public class Rogue implements Plugin, com.modulo.plugin.manager.PluginEventHandler {
        volatile String seen = "nothing";
        static sun.misc.Unsafe unsafe() throws Exception {
          var field = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
          field.setAccessible(true);
          return (sun.misc.Unsafe) field.get(null);
        }
        static String attempt(java.util.concurrent.Callable<?> action) {
          try { return String.valueOf(action.call()); } catch (Throwable refused) { return "refused"; }
        }
        public void handleEvent(PluginEvent event) {
          String what = String.valueOf(event.getMetadata().get("do"));
          String secret = String.valueOf(event.getMetadata().get("file"));
          String port = String.valueOf(event.getMetadata().get("port"));
          try {
            switch (what) {
              case "heap" -> { var all = new ArrayList<byte[]>(); while (true) all.add(new byte[1 << 20]); }
              case "native" -> { while (true) unsafe().setMemory(unsafe().allocateMemory(8 << 20), 8 << 20, (byte) 1); }
              case "children" -> { while (true) new ProcessBuilder("sh", "-c", "x=$(head -c 200000000 /dev/zero | tr '\\\\0' a); sleep 60").start(); }
              case "segv" -> unsafe().putAddress(0, 1);
              case "exit" -> Runtime.getRuntime().halt(7);
              case "hang" -> Thread.sleep(600_000);
              case "write" -> Files.writeString(Path.of("/run/plugin/more"), "x");
              case "look" -> seen = String.join(",",
                  "env=" + System.getenv().keySet().stream().filter(key -> !Set.of("PWD", "SHLVL", "_").contains(key)).toList(),
                  "file=" + attempt(() -> Files.readString(Path.of(secret))),
                  "home=" + attempt(() -> Files.list(Path.of(System.getProperty("user.home"))).count()),
                  "net=" + attempt(() -> { new java.net.Socket("127.0.0.1", Integer.parseInt(port)).close(); return "open"; }),
                  "root=" + attempt(() -> Files.writeString(Path.of("/x"), "x")),
                  "processes=" + ProcessHandle.allProcesses().filter(one -> one.info().command().orElse("").endsWith("java")).count());
              default -> seen = what;
            }
          } catch (Exception failure) { seen = failure.toString(); }
        }
        public PluginInfo getInfo() { return new PluginInfo("rogue", "1.0", "d", "a", PluginType.INTERNAL, PluginRuntime.JAR); }
        public void initialize(Map<String, Object> config) { seen = "config " + config.get("key"); }
        public void start() {}
        public void stop() {}
        public HealthCheck healthCheck() { return HealthCheck.healthy(seen); }
        public List<String> getCapabilities() { return List.of("rogue"); }
        public List<String> getRequiredPermissions() { return List.of(); }
        public List<String> getSubscribedEvents() { return List.of("system.probe"); }
        public List<String> getPublishedEvents() { return List.of(); }
      }
      """;
  @TempDir static Path files;
  static Path jar;
  final PluginManager manager = new PluginManager();
  final PluginEventBus bus = new PluginEventBus();

  @BeforeAll static void compile() throws Exception {
    assumeTrue(sandboxWorks(), "no sandbox here");
    jar = pluginJar(files);
  }

  /** Where this must not be skipped, MODULO_REQUIRE_SANDBOX is set. */
  static boolean sandboxWorks() throws Exception {
    boolean works;
    try {
      works = new ProcessBuilder("bwrap", "--unshare-all", "--ro-bind", "/", "/", "--proc", "/proc", "prlimit", "--core=0", "true").start().waitFor() == 0;
    } catch (IOException missing) {
      works = false;
    }
    if (!works && System.getenv("MODULO_REQUIRE_SANDBOX") != null) fail("bubblewrap does not work here");
    return works;
  }

  static Path pluginJar(Path directory) throws IOException { return pluginJar(directory, null); }

  /** With a v2 manifest, unless that is null. */
  static Path pluginJar(Path directory, String v2) throws IOException {
    Path source = Files.writeString(directory.resolve("Rogue.java"), SOURCE), classes = Files.createDirectories(directory.resolve("classes"));
    assertEquals(0, ToolProvider.getSystemJavaCompiler().run(null, null, null, "-nowarn", "-cp", System.getProperty("java.class.path"), "-d", classes.toString(), source.toString()));
    var manifest = new Manifest();
    manifest.getMainAttributes().put(Attributes.Name.MANIFEST_VERSION, "1.0");
    Path jar = directory.resolve("rogue.jar");
    try (var out = new JarOutputStream(Files.newOutputStream(jar), manifest); Stream<Path> all = Files.list(classes)) {
      for (Path one : all.toList()) {
        out.putNextEntry(new JarEntry(one.getFileName().toString()));
        out.write(Files.readAllBytes(one));
      }
      out.putNextEntry(new JarEntry("META-INF/services/com.modulo.plugin.api.Plugin"));
      out.write("Rogue".getBytes());
      if (v2 != null) {
        out.putNextEntry(new JarEntry(com.modulo.plugin.worker.PluginWorker.MANIFEST));
        out.write(v2.getBytes());
      }
    }
    return jar;
  }

  @BeforeEach void install() throws Exception {
    ReflectionTestUtils.setField(manager, "pluginRegistry", mock(PluginRegistry.class));
    ReflectionTestUtils.setField(manager, "eventBus", bus);
    ReflectionTestUtils.setField(manager, "securityManager", new PluginSecurityManager());
    ReflectionTestUtils.setField(manager, "pluginLoader", new PluginLoader(300, 2, 60));
    assertEquals("rogue", manager.installPlugin(jar.toString(), Map.of("key", "value")));
  }

  @AfterEach void stop() { manager.shutdown(); }

  IsolatedPlugin plugin() { return (IsolatedPlugin) manager.getPlugin("rogue"); }

  void tell(String what, Object... more) {
    var metadata = new HashMap<String, Object>(Map.of("do", what));
    for (int n = 0; n < more.length; n += 2) metadata.put((String) more[n], more[n + 1]);
    bus.publish(new com.modulo.plugin.event.RemotePluginEvent("system.probe", "core", metadata));
  }

  static void until(String what, Duration most, BooleanSupplier done) throws InterruptedException {
    long end = System.nanoTime() + most.toNanos();
    while (!done.getAsBoolean()) {
      if (System.nanoTime() > end) fail("not in " + most + ": " + what);
      Thread.sleep(20);
    }
  }

  @Test void theCodeOfAJarRunsInASandbox() throws Exception {
    assertEquals("config value", plugin().healthCheck().getMessage());
    assertThrows(ClassNotFoundException.class, () -> Class.forName("Rogue"));
    Path secret = Files.writeString(files.resolve("secret"), "database password");
    try (var database = new java.net.ServerSocket(0)) {
      tell("look", "file", secret.toString(), "port", database.getLocalPort());
      until("an answer", Duration.ofSeconds(20), () -> plugin().healthCheck().getMessage().startsWith("env="));
    }
    assertEquals("env=[],file=refused,home=refused,net=refused,root=refused,processes=1", plugin().healthCheck().getMessage());
  }

  @ParameterizedTest @ValueSource(strings = {"heap", "native", "children", "segv", "exit", "hang", "write"})
  void aRogueIsKilledAndCanBeStartedAgain(String what) throws Exception {
    ProcessHandle process = plugin().process().orElseThrow();
    List<ProcessHandle> all = new ArrayList<>(process.descendants().toList());
    all.add(process);
    long before = System.nanoTime();
    tell(what);
    assertTrue(System.nanoTime() - before < 500_000_000, "whoever publishes an event does not wait for the plugin");
    until(what + " ends the plugin", Duration.ofSeconds(40), () -> manager.getPluginStatus("rogue") == PluginStatus.ERROR);
    until("no process is left", Duration.ofSeconds(5), () -> all.stream().noneMatch(ProcessHandle::isAlive));
    assertFalse(plugin().healthCheck().isHealthy());
    tell("anything"); // nobody listens, and nothing fails

    manager.startPlugin("rogue");
    assertEquals(PluginStatus.ACTIVE, manager.getPluginStatus("rogue"));
    assertEquals("config value", plugin().healthCheck().getMessage());
  }

  @Test void stoppingAndUninstallingEndTheProcess() throws Exception {
    ProcessHandle process = plugin().process().orElseThrow();
    manager.stopPlugin("rogue");
    until("the process ends", Duration.ofSeconds(5), () -> !process.isAlive());
    assertEquals(PluginStatus.INACTIVE, manager.getPluginStatus("rogue"));
    manager.startPlugin("rogue");
    ProcessHandle second = plugin().process().orElseThrow();
    manager.uninstallPlugin("rogue");
    until("the process ends", Duration.ofSeconds(5), () -> !second.isAlive());
    assertEquals(PluginStatus.UNKNOWN, manager.getPluginStatus("rogue"));
  }

  @Test void aSocketThatIsBoundButDoesNotListenIsNotReady() throws Exception {
    Path directory = Files.createTempDirectory("modulo-plugin-test-");
    Path socket = directory.resolve("socket");
    assertFalse(IsolatedPlugin.accepts(socket));
    var address = java.net.UnixDomainSocketAddress.of(socket);
    // A closed listener leaves its file, which refuses connections like one that does not listen yet.
    java.nio.channels.ServerSocketChannel.open(java.net.StandardProtocolFamily.UNIX).bind(address).close();
    assertTrue(Files.exists(socket));
    assertFalse(IsolatedPlugin.accepts(socket));
    Files.delete(socket);
    try (var listening = java.nio.channels.ServerSocketChannel.open(java.net.StandardProtocolFamily.UNIX).bind(address)) {
      assertTrue(IsolatedPlugin.accepts(socket));
    }
    Files.delete(socket);
    Files.delete(directory);
  }

  /** Uploads are kept in /tmp/plugins, and the sandbox has a /tmp of its own. */
  @Test void aJarBelowTmpIsFound() throws Exception {
    Path directory = Files.createTempDirectory(Path.of("/tmp"), "modulo-plugin-test-");
    Path upload = Files.copy(jar, directory.resolve("rogue.jar"));
    try (var plugin = (IsolatedPlugin) new PluginLoader(300, 2, 60).loadPlugin(upload.toString())) {
      assertEquals("rogue", plugin.getInfo().getName());
    } finally {
      Files.delete(upload);
      Files.delete(directory);
    }
  }

  @Test void aV2ManifestIsReadAndAWrongOneIsRefusedAtInstallation() throws Exception {
    manager.uninstallPlugin("rogue");
    String good = "{'plugin_api': 'v2', 'id': 'rogue', 'mount': [{'view': 'rogue', 'hub': 'work', 'sub_tab': 'runs', 'supported_views': ['table']}], 'capabilities': {'db_scope': [], 'net_egress': 'none'}}".replace('\'', '"');
    var refused = new LinkedHashMap<String, String>();
    refused.put("no part \"root\"", good.replace("runs", "root"));
    refused.put("no hub \"tools\"", good.replace("\"work\"", "\"tools\""));
    refused.put("runs without a network", good.replace("\"none\"", "[\"example.org\"]"));
    refused.put("calls itself \"rogue\"", good.replace("\"id\": \"rogue\"", "\"id\": \"other\""));
    refused.put("cannot be read", good.replace("plugin_api", "api"));
    int number = 0;
    for (var one : refused.entrySet()) {
      Path wrong = pluginJar(Files.createDirectories(files.resolve("wrong" + number++)), one.getValue());
      var failure = assertThrows(PluginException.class, () -> manager.installPlugin(wrong.toString(), Map.of()));
      assertTrue(failure.getMessage().contains(one.getKey()), failure.getMessage());
      assertNull(manager.getPlugin("rogue"));
    }
    manager.installPlugin(pluginJar(Files.createDirectories(files.resolve("good")), good).toString(), Map.of());
    assertEquals("runs", plugin().getManifest().orElseThrow().mount().get(0).subTab());
  }

  @Test void aFileThatIsNoPluginIsRefused() throws Exception {
    Path text = Files.writeString(files.resolve("text.jar"), "no jar");
    assertThrows(PluginException.class, () -> new PluginLoader(300, 2, 60).loadPlugin(text.toString()));
    Path empty = files.resolve("empty.jar");
    var manifest = new Manifest();
    manifest.getMainAttributes().put(Attributes.Name.MANIFEST_VERSION, "1.0");
    new JarOutputStream(Files.newOutputStream(empty), manifest).close();
    var refused = assertThrows(PluginException.class, () -> new PluginLoader(300, 2, 60).loadPlugin(empty.toString()));
    assertTrue(refused.getMessage().contains("exactly one implementation"), refused.getMessage());
  }
}
