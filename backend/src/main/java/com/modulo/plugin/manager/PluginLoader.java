package com.modulo.plugin.manager;

import com.modulo.plugin.api.Plugin;
import com.modulo.plugin.api.PluginException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.jar.JarFile;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Starts a JAR plugin in its own process. No code of a JAR is loaded into this one (#45). */
@Component
public class PluginLoader {
  private final IsolatedPlugin.Limits limits;

  public PluginLoader(@Value("${modulo.plugins.isolation.memory-mb:384}") int memoryMb,
      @Value("${modulo.plugins.isolation.call-timeout-seconds:10}") int callSeconds,
      @Value("${modulo.plugins.isolation.start-timeout-seconds:30}") int startSeconds) {
    limits = new IsolatedPlugin.Limits(memoryMb, callSeconds, startSeconds);
  }

  /** {@code pluginPath}: a JAR, or a directory with classes for development. The caller closes the plugin. */
  public Plugin loadPlugin(String pluginPath) throws PluginException {
    if (pluginPath == null || pluginPath.isBlank()) throw new PluginException("The plugin has no file");
    Path path = Path.of(pluginPath);
    if (Files.isDirectory(path)) return IsolatedPlugin.launch(path, limits);
    if (!Files.isRegularFile(path) || !pluginPath.endsWith(".jar")) throw new PluginException("Not a plugin file: " + path.getFileName());
    try (JarFile jar = new JarFile(path.toFile())) {
      if (jar.getManifest() == null) throw new PluginException("JAR file missing manifest: " + path.getFileName());
    } catch (IOException damaged) {
      throw new PluginException("Not a JAR file: " + path.getFileName(), damaged);
    }
    return IsolatedPlugin.launch(path, limits);
  }
}
