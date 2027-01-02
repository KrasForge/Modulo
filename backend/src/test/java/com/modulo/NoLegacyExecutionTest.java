package com.modulo;

import static org.assertj.core.api.Assertions.assertThat;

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

/**
 * Modulo runs no workflows, evaluates no scripts or WASM modules, and asks no models (issue 64, ADR 0012).
 * Workflows run in Praxis and Techne via the {@code domain_events} outbox.
 */
class NoLegacyExecutionTest {
  private static final Path MAIN = Path.of("src/main");
  private static final String LEGACY = "com/modulo/blueprint/";
  /** Addresses, paths, libraries and key names of language and embedding models. */
  private static final Pattern MODEL = Pattern.compile("api\\.openai\\.com|openai|anthropic|generativelanguage\\.googleapis|api\\.mistral|cohere\\.(ai|com)|huggingface"
      + "|openrouter|api\\.deepseek|ollama|litellm|langchain4j|springframework\\.ai|bedrock|onnxruntime|ai\\.djl|/v1/(chat|completions|messages|embeddings)|chat/completions"
      + "|modulo\\.embeddings\\.url|:8110", Pattern.CASE_INSENSITIVE);
  private static final Pattern EVALUATOR = Pattern.compile("javax\\.script|ScriptEngine|org\\.graalvm|quickjs|chicory|SpelExpressionParser|groovy\\.lang", Pattern.CASE_INSENSITIVE);
  /** Reads the header of an uploaded legacy JAR module and runs nothing. */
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
    // These two name providers only to decide what restricted data may reach; neither calls a model.
    sources.computeIfPresent("com/modulo/integrations/noesis/NoesisIntakeBridge.java", (name, text) -> text.replace("\"openai\", \"anthropic\", ", ""));
    sources.computeIfPresent("com/modulo/life/PersonalVaultCustodyGuard.java", (name, text) -> text.replace("\"ollama_local\"", ""));
    assertThat(sources).hasSizeGreaterThan(250);
    assertThat(containing(sources, MODEL)).isEmpty();
    assertThat(MODEL.matcher(Files.readString(Path.of("pom.xml"))).find()).isFalse();
  }

  @Test void noScriptOrWasmEvaluatorRemains() throws IOException {
    assertThat(containing(sources(), EVALUATOR).stream().filter(file -> file.endsWith(".java"))).allMatch(READS_MODULES::contains);
    String pom = Files.readString(Path.of("pom.xml"));
    assertThat(pom).doesNotContain("quickjs4j").doesNotContain("com.dylibso.chicory");
  }

  @Test void legacyBlueprintPackageAndReferencesAreGone() throws IOException {
    var sources = sources();
    assertThat(sources.keySet().stream().filter(file -> file.startsWith(LEGACY))).isEmpty();
    assertThat(containing(sources, Pattern.compile("com\\.modulo\\.blueprint\\."))).isEmpty();
    assertThat(Files.exists(Path.of("../services/script-sandbox-plugin"))).isFalse();
  }
}
