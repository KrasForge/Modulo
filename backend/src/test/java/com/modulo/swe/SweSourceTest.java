package com.modulo.swe;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;

class SweSourceTest {
  @Test
  void findsImportsInEachLanguage() {
    Map<String, String> files = new TreeMap<>(Map.ofEntries(
        Map.entry("src/app/__init__.py", ""),
        Map.entry("src/app/ledger.py", "from app.mux import stream\nimport os, app.util.text as t\n"),
        Map.entry("src/app/mux.py", "from . import ledger\nfrom .util import (\n  text,\n)\n"),
        Map.entry("src/app/util/__init__.py", ""),
        Map.entry("src/app/util/text.py", "from ..mux import x\n"),
        Map.entry("web/src/a/View.tsx", "import { b } from '../b';\nconst c = import('@/c/C');\nimport React from 'react';\n"),
        Map.entry("web/src/b/index.ts", ""), Map.entry("web/src/c/C.ts", ""),
        Map.entry("j/src/main/java/com/x/A.java", "import com.x.y.B;\nimport static com.x.y.C.run;\nimport java.util.List;\n"),
        Map.entry("j/src/main/java/com/x/y/B.java", ""), Map.entry("j/src/main/java/com/x/y/C.java", ""),
        Map.entry("crates/my-core/src/lib.rs", "use crate::deep::Thing;\n"), Map.entry("crates/my-core/src/deep/mod.rs", ""),
        Map.entry("crates/app/src/main.rs", "use my_core::deep;\nuse std::io;\n"),
        Map.entry("tests/test_ledger.py", "import app.ledger\n")));
    Map<String, Set<String>> imports = SweSource.imports(files);
    assertThat(imports.get("src/app/ledger.py")).containsExactlyInAnyOrder("src/app/mux.py", "src/app/util/text.py");
    assertThat(imports.get("src/app/mux.py")).containsExactlyInAnyOrder("src/app/ledger.py", "src/app/util/text.py");
    assertThat(imports.get("src/app/util/text.py")).containsExactly("src/app/mux.py");
    assertThat(imports.get("web/src/a/View.tsx")).containsExactlyInAnyOrder("web/src/b/index.ts", "web/src/c/C.ts");
    assertThat(imports.get("j/src/main/java/com/x/A.java")).containsExactlyInAnyOrder("j/src/main/java/com/x/y/B.java", "j/src/main/java/com/x/y/C.java");
    assertThat(imports.get("crates/my-core/src/lib.rs")).containsExactly("crates/my-core/src/deep/mod.rs");
    assertThat(imports.get("crates/app/src/main.rs")).containsExactly("crates/my-core/src/deep/mod.rs");
    assertThat(imports).doesNotContainKey("tests/test_ledger.py");

    SweSource.Graph graph = SweSource.graph(new SweGitHub.Source("c", files), "src/app/");
    assertThat(graph.modules()).extracting(SweSource.Module::name).containsExactly("__init__.py", "ledger.py", "mux.py", "util/__init__.py", "util/text.py");
    assertThat(graph.edges()).extracting(e -> e.from() + ">" + e.to()).containsExactly("1>2", "1>4", "2>1", "2>4", "4>2");
  }

  @Test
  void joinsFoldersUntilTheMatrixCanBeRead() {
    Map<String, String> files = new TreeMap<>();
    for (int i = 0; i < 90; i++) files.put("m" + i % 9 + "/f" + i + ".ts", "import '../m" + (i + 1) % 9 + "/f" + (i + 1) % 90 + "';");
    SweSource.Graph graph = SweSource.graph(new SweGitHub.Source("c", files), "");
    assertThat(graph.modules()).hasSize(9).allMatch(m -> m.files() == 10);
    assertThat(graph.edges()).hasSize(9).allMatch(e -> e.count() == 10);
  }

  @Test
  void readsClausesAndTheFilesThatNameThem() {
    Map<String, String> files = Map.of("changes/swe-14/spec.md", "# X\n- **REQ-002**: WHEN a, the system SHALL b.\n- The system SHALL c.\nNothing here.\n",
        "src/a.py", "# swe-14 REQ-002", "tests/test_a.py", "# swe-14/REQ-002", "src/other.py", "# swe-15 REQ-002", "src/c.py", "# swe-14 REQ-0021");
    assertThat(SweSource.clauses(files)).containsExactly(new SweSource.Clause("swe-14/REQ-002", "WHEN a, the system SHALL b."),
        new SweSource.Clause("swe-14/REQ-001", "The system SHALL c."));
    assertThat(SweSource.mentions(files, "swe-14/REQ-002")).containsExactlyInAnyOrder("src/a.py", "tests/test_a.py");
  }

  @Test
  void aSymbolChangesOnlyWhenItsOwnTextDoes() {
    String python = "import x\n\ndef first(\n    a,\n) -> int:\n    return 1\n\n\ndef second():\n    return 2\n";
    assertThat(SweSource.block(python, "first")).contains("def first(\n    a,\n) -> int:\n    return 1");
    String java = "class A {\n  @Test\n  public int one(int a) {\n    return a;\n  }\n\n  public int two() {\n    return one(2);\n  }\n}\n";
    assertThat(SweSource.block(java, "one").orElseThrow()).startsWith("  public int one").doesNotContain("two");
    for (String text : List.of(python, java)) assertThat(SweSource.block(text, "absent")).isEmpty();
    Map<String, String> before = Map.of("a.py", python);
    Map<String, String> after = Map.of("a.py", python.replace("return 2", "return 3"));
    assertThat(SweSource.digest(before, "a.py#first")).isEqualTo(SweSource.digest(after, "a.py#first"));
    assertThat(SweSource.digest(before, "a.py#second")).isNotEqualTo(SweSource.digest(after, "a.py#second"));
    assertThat(SweSource.digest(before, "gone.py")).isEmpty();
  }
}
