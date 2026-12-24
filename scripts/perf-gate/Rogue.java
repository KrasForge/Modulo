import com.modulo.plugin.api.*;
import com.modulo.plugin.event.PluginEvent;
import com.modulo.plugin.manager.PluginEventHandler;
import java.util.List;
import java.util.Map;

/** A plugin that, as soon as it is started, takes all the memory it can get or crashes with SIGSEGV. */
public class Rogue implements Plugin, PluginEventHandler {
  private String mode;

  @Override public void handleEvent(PluginEvent event) {
    try {
      var field = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
      field.setAccessible(true);
      var unsafe = (sun.misc.Unsafe) field.get(null);
      if ("segv".equals(mode)) unsafe.putAddress(0, 1);
      while (true) unsafe.setMemory(unsafe.allocateMemory(8 << 20), 8 << 20, (byte) 1);
    } catch (ReflectiveOperationException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  @Override public PluginInfo getInfo() { return new PluginInfo("rogue", "1.0", "", "", PluginType.INTERNAL, PluginRuntime.JAR); }
  @Override public void initialize(Map<String, Object> config) { mode = String.valueOf(config.get("mode")); }
  @Override public void start() {}
  @Override public void stop() {}
  @Override public HealthCheck healthCheck() { return HealthCheck.healthy(mode); }
  @Override public List<String> getCapabilities() { return List.of("rogue"); }
  @Override public List<String> getRequiredPermissions() { return List.of(); }
  @Override public List<String> getSubscribedEvents() { return List.of("system.plugin_started"); }
  @Override public List<String> getPublishedEvents() { return List.of(); }
}
