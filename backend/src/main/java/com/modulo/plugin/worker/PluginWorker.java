package com.modulo.plugin.worker;

import com.modulo.plugin.api.HealthCheck;
import com.modulo.plugin.api.Plugin;
import com.modulo.plugin.api.PluginInfo;
import com.modulo.plugin.event.EventEnvelopeCodec;
import com.modulo.plugin.grpc.*;
import com.modulo.plugin.manager.PluginEventHandler;
import com.modulo.plugin.api.BlueprintNodeProvider;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.netty.shaded.io.grpc.netty.NettyServerBuilder;
import io.grpc.netty.shaded.io.netty.channel.nio.NioEventLoopGroup;
import io.grpc.netty.shaded.io.netty.channel.socket.nio.NioServerDomainSocketChannel;
import io.grpc.stub.StreamObserver;
import java.net.UnixDomainSocketAddress;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.Executors;

/**
 * The process that runs one JAR plugin (#45): {@code PluginWorker <jar or directory> <socket>}. It
 * serves the same contract as an EXTERNAL workload, on a Unix socket. The plugin's code is loaded
 * here and nowhere else; {@code com.modulo.plugin.manager.IsolatedPlugin} starts this process.
 */
public final class PluginWorker extends PluginServiceGrpc.PluginServiceImplBase {
  /** Operation of {@code Execute} that delivers an event. */
  public static final String EVENT = "modulo.event";
  /** Where a JAR has its manifest. */
  public static final String MANIFEST = "META-INF/modulo-plugin.json";
  private final Plugin plugin;

  private PluginWorker(Plugin plugin) { this.plugin = plugin; }

  public static void main(String[] args) throws Exception {
    PluginWorker worker = new PluginWorker(load(Path.of(args[0])));
    var group = new NioEventLoopGroup(1);
    Server server = NettyServerBuilder.forAddress(UnixDomainSocketAddress.of(args[1]))
        .channelType(NioServerDomainSocketChannel.class).bossEventLoopGroup(group).workerEventLoopGroup(group)
        .executor(Executors.newFixedThreadPool(4)).addService(worker).addService(worker.new Second()).build().start();
    server.awaitTermination();
  }

  /** What a plugin with {@code plugin_api = "v2"} says in addition. */
  private final class Second extends PluginServiceV2Grpc.PluginServiceV2ImplBase {
    @Override public void getManifest(ManifestRequest request, StreamObserver<ManifestResponse> observer) {
      URL file = ((URLClassLoader) plugin.getClass().getClassLoader()).findResource(MANIFEST);
      if (file == null) observer.onError(Status.UNIMPLEMENTED.withDescription("a v1 plugin").asRuntimeException());
      else answer(observer, () -> {
        try (var text = file.openStream()) {
          return ManifestResponse.newBuilder().setManifestJson(new String(text.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)).build();
        }
      });
    }
  }

  static Plugin load(Path path) throws Exception {
    Path classes = Files.isDirectory(path.resolve("classes")) ? path.resolve("classes") : path;
    var loader = new URLClassLoader(new URL[] {classes.toUri().toURL()}, PluginWorker.class.getClassLoader());
    List<Plugin> found = new ArrayList<>();
    for (Plugin one : ServiceLoader.load(Plugin.class, loader)) {
      if (one.getClass().getClassLoader() == loader) found.add(one);
    }
    if (found.size() != 1) throw new IllegalArgumentException("a plugin has exactly one implementation of Plugin, this one has " + found.size());
    if (found.get(0) instanceof BlueprintNodeProvider) {
      throw new IllegalArgumentException("a JAR plugin cannot add Blueprint nodes, because they would run in the backend");
    }
    return found.get(0);
  }

  private interface Answer<T> { T get() throws Exception; }

  /** The plugin's own failure is an answer. Without memory the process is of no more use, so it ends. */
  private static <T> void answer(StreamObserver<T> observer, Answer<T> answer) {
    try {
      observer.onNext(answer.get());
      observer.onCompleted();
    } catch (Exception failure) {
      observer.onError(Status.INTERNAL.withDescription(String.valueOf(failure.getMessage())).asRuntimeException());
    } catch (OutOfMemoryError full) { // from native memory, which -XX:+ExitOnOutOfMemoryError does not cover
      Runtime.getRuntime().halt(3);
    }
  }

  private static String text(String value) { return value == null ? "" : value; }
  private static List<String> list(List<String> value) { return value == null ? List.of() : value; }

  @Override public void getInfo(InfoRequest request, StreamObserver<InfoResponse> observer) {
    answer(observer, () -> {
      PluginInfo info = plugin.getInfo();
      return InfoResponse.newBuilder().setName(text(info.getName())).setVersion(text(info.getVersion()))
          .setDescription(text(info.getDescription())).setAuthor(text(info.getAuthor()))
          .addAllRequiredPermissions(list(plugin.getRequiredPermissions())).build();
    });
  }

  @Override public void getCapabilities(CapabilitiesRequest request, StreamObserver<CapabilitiesResponse> observer) {
    answer(observer, () -> CapabilitiesResponse.newBuilder().addAllSupportedOperations(list(plugin.getCapabilities()))
        .addAllSupportedEvents(plugin instanceof PluginEventHandler ? list(plugin.getSubscribedEvents()) : List.of()).build());
  }

  @Override public void initialize(InitializeRequest request, StreamObserver<InitializeResponse> observer) {
    answer(observer, () -> {
      plugin.initialize(new HashMap<>(request.getConfigMap()));
      return InitializeResponse.newBuilder().setSuccess(true).build();
    });
  }

  @Override public void start(StartRequest request, StreamObserver<StartResponse> observer) {
    answer(observer, () -> {
      plugin.start();
      return StartResponse.newBuilder().setSuccess(true).build();
    });
  }

  @Override public void stop(StopRequest request, StreamObserver<StopResponse> observer) {
    answer(observer, () -> {
      plugin.stop();
      return StopResponse.newBuilder().setSuccess(true).build();
    });
  }

  @Override public void healthCheck(HealthCheckRequest request, StreamObserver<HealthCheckResponse> observer) {
    answer(observer, () -> {
      HealthCheck health = plugin.healthCheck();
      HealthStatus status = switch (health.getStatus()) {
        case HEALTHY -> HealthStatus.HEALTHY;
        case DEGRADED -> HealthStatus.DEGRADED;
        case UNHEALTHY -> HealthStatus.UNHEALTHY;
        case UNKNOWN -> HealthStatus.UNKNOWN_HEALTH;
      };
      return HealthCheckResponse.newBuilder().setHealth(status).setMessage(text(health.getMessage())).build();
    });
  }

  @Override public void execute(ExecuteRequest request, StreamObserver<ExecuteResponse> observer) {
    answer(observer, () -> {
      if (!EVENT.equals(request.getOperation()) || !(plugin instanceof PluginEventHandler handler)) {
        return ExecuteResponse.newBuilder().setSuccess(false).setErrorCode("UNSUPPORTED_OPERATION").build();
      }
      handler.handleEvent(EventEnvelopeCodec.decode(EventEnvelopeCodec.fromJsonBytes(request.getPayload().toByteArray())));
      return ExecuteResponse.newBuilder().setSuccess(true).build();
    });
  }
}
