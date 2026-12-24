package com.modulo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.modulo.blueprint.LegacyBlueprints;
import com.modulo.blueprint.execution.WorkflowOperationsService;
import com.modulo.blueprint.execution.WorkflowOperationsWorker;
import com.modulo.blueprint.execution.WorkflowRetention;
import com.modulo.blueprint.execution.WorkflowScheduler;
import com.modulo.blueprint.sandbox.ScriptSandbox;
import com.modulo.blueprint.sandbox.ScriptSandboxConfig;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/**
 * Modulo runs no workflows and asks no models (issue 64). What still can run a Blueprint is listed here, does nothing
 * with {@code MODULO_LEGACY_BLUEPRINTS=false}, and is deleted after 14 days of parity (tools/legacy_runs/README.md).
 */
class NoLegacyExecutionTest {
  private static final Path MAIN = Path.of("src/main");
  /** To be deleted. */
  private static final String LEGACY = "com/modulo/blueprint/";
  /** What uses it from outside, and has to let go of it in the same change. This list only gets shorter. */
  private static final List<String> USERS = List.of(
      "com/modulo/harness/PersonalHarnessNodes.java",
      "com/modulo/pack/AuditPackService.java",
      "com/modulo/pack/PackAuthoringService.java",
      "com/modulo/pack/PackController.java",
      "com/modulo/pack/PackManifestValidator.java",
      "com/modulo/pack/PackService.java",
      "com/modulo/pack/WorkspacePackRuntimeWorker.java",
      "com/modulo/pack/WorkspacePackService.java",
      "com/modulo/plugin/api/BlueprintNodeProvider.java",
      "com/modulo/plugin/manager/PluginManager.java");
  /** Addresses, paths, libraries and key names of language and embedding models. */
  private static final Pattern MODEL = Pattern.compile("api\\.openai\\.com|openai|anthropic|generativelanguage\\.googleapis|api\\.mistral|cohere\\.(ai|com)|huggingface"
      + "|openrouter|api\\.deepseek|ollama|litellm|langchain4j|springframework\\.ai|bedrock|onnxruntime|ai\\.djl|/v1/(chat|completions|messages|embeddings)|chat/completions"
      + "|modulo\\.embeddings\\.url|:8110", Pattern.CASE_INSENSITIVE);
  private static final Pattern EVALUATOR = Pattern.compile("javax\\.script|ScriptEngine|org\\.graalvm|quickjs|chicory|SpelExpressionParser|groovy\\.lang", Pattern.CASE_INSENSITIVE);
  /** Reads the header of an uploaded module and runs nothing. */
  private static final List<String> READS_MODULES = List.of("com/modulo/plugin/submission/PluginValidationService.java");

  private static Map<String, String> sources() throws IOException {
    var found = new TreeMap<String, String>();
    try (var files = Files.walk(MAIN)) {
      for (Path file : files.filter(Files::isRegularFile).filter(f -> f.toString().matches(".*\\.(java|properties|ya?ml)")).toList()) {
        found.put(MAIN.relativize(file).toString().replace("java/", ""), Files.readString(file));
      }
    }
    return found;
  }

  private static TreeSet<String> containing(Map<String, String> sources, Pattern pattern) {
    return sources.entrySet().stream().filter(file -> pattern.matcher(file.getValue()).find()).map(Map.Entry::getKey).collect(Collectors.toCollection(TreeSet::new));
  }

  @Test void noModelIsAskedDirectly() throws IOException {
    var sources = new TreeMap<>(sources());
    // The one address with that name is the contract of Noesis.
    sources.computeIfPresent("com/modulo/knowledge/NoesisEmbeddings.java", (name, text) -> text.replace("/api/v1/embeddings", ""));
    assertThat(sources).hasSizeGreaterThan(300);
    assertThat(containing(sources, MODEL)).isEmpty();
    assertThat(MODEL.matcher(Files.readString(Path.of("pom.xml"))).find()).isFalse();
  }

  @Test void scriptsAreEvaluatedOnlyInWhatIsDeleted() throws IOException {
    assertThat(containing(sources(), EVALUATOR).stream().filter(file -> file.endsWith(".java"))).allMatch(file -> file.startsWith(LEGACY) || READS_MODULES.contains(file));
  }

  @Test void nothingNewDependsOnTheRunner() throws IOException {
    var users = containing(sources(), Pattern.compile("com\\.modulo\\.blueprint\\."));
    users.removeIf(file -> file.startsWith(LEGACY));
    assertThat(users).containsExactlyElementsOf(USERS);
  }

  @Configuration
  @Import({ScriptSandboxConfig.class, WorkflowScheduler.class, WorkflowOperationsWorker.class, WorkflowRetention.class})
  static class Runner {}

  /** The tests have a profile that switches the workers off by itself. */
  private static final String PROFILE = "spring.profiles.active=production";

  @Test void frozenThereIsNoSchedulerAndNoSandbox() {
    new ApplicationContextRunner().withUserConfiguration(Runner.class).withPropertyValues(PROFILE, LegacyBlueprints.PROPERTY + "=false").run(context -> {
      assertThat(context).hasNotFailed();
      assertThat(context).doesNotHaveBean(ScriptSandbox.class).doesNotHaveBean(WorkflowScheduler.class)
          .doesNotHaveBean(WorkflowOperationsWorker.class).doesNotHaveBean(WorkflowRetention.class);
    });
    new ApplicationContextRunner().withUserConfiguration(ScriptSandboxConfig.class).run(context -> assertThat(context).hasSingleBean(ScriptSandbox.class));
    new ApplicationContextRunner().withPropertyValues(PROFILE).withUserConfiguration(WorkflowRetention.class).withBean(WorkflowOperationsService.class, () -> mock(WorkflowOperationsService.class))
        .run(context -> assertThat(context).hasSingleBean(WorkflowRetention.class));
  }
}
