package com.modulo.swe;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What can be read from the source without running it: imports between modules, requirement clauses, and the text of a symbol. */
public final class SweSource {
  static final int MOST_MODULES = 40;
  private static final Pattern TEST = Pattern.compile("(^|/)(tests?|__tests__|e2e|benches)/|(^|/)(test_[^/]*|conftest)\\.py$|_test\\.(py|rs)$|\\.(test|spec)\\.[jt]sx?$|Tests?\\.java$");
  private static final Pattern PYTHON = Pattern.compile("(?m)^[ \\t]*(?:from[ \\t]+(\\.*[\\w.]*)[ \\t]+import[ \\t]+(\\([^)]*\\)|[^\\n#]+)|import[ \\t]+([\\w., \\t]+))");
  private static final Pattern SCRIPT = Pattern.compile("(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\(\\s*)['\"]([^'\"\\n]+)['\"]");
  private static final Pattern JAVA = Pattern.compile("(?m)^import\\s+(?:static\\s+)?([\\w.]+)(?:\\.\\*)?;");
  private static final Pattern RUST = Pattern.compile("(?m)^[ \\t]*(?:pub(?:\\([^)]*\\))?\\s+)?use\\s+(\\w+)((?:::\\w+)*)");

  private SweSource() {}

  public record Module(String name, int files) {}

  public record Edge(int from, int to, int count, String example) {}

  public record Graph(String commit, String prefix, List<Module> modules, List<Edge> edges) {}

  static boolean isTest(String path) {
    return TEST.matcher(path).find();
  }

  // ------------------------------------------------------------------ modules

  /** Modules under a folder with the imports between them. Folders are joined until a matrix of them can still be read. */
  public static Graph graph(SweGitHub.Source source, String prefix) {
    Map<String, Set<String>> imports = imports(source.files());
    List<String> inside = imports.keySet().stream().filter(path -> path.startsWith(prefix)).toList();
    int depth = inside.stream().mapToInt(path -> path.substring(prefix.length()).split("/").length).max().orElse(1);
    while (depth > 1 && names(inside, prefix, depth).size() > MOST_MODULES) depth--;
    List<String> names = names(inside, prefix, depth).stream().limit(MOST_MODULES).toList();
    Map<String, Integer> index = new HashMap<>();
    int[] files = new int[names.size()];
    for (int i = 0; i < names.size(); i++) index.put(names.get(i), i);
    Map<List<Integer>, int[]> counts = new TreeMap<>((a, b) -> a.get(0).equals(b.get(0)) ? a.get(1) - b.get(1) : a.get(0) - b.get(0));
    Map<List<Integer>, String> examples = new HashMap<>();
    for (String path : inside) {
      Integer from = index.get(module(path, prefix, depth));
      if (from == null) continue;
      files[from]++;
      for (String target : imports.get(path)) {
        Integer to = target.startsWith(prefix) ? index.get(module(target, prefix, depth)) : null;
        if (to == null || to.equals(from)) continue;
        counts.computeIfAbsent(List.of(from, to), pair -> new int[1])[0]++;
        examples.putIfAbsent(List.of(from, to), path + " → " + target);
      }
    }
    List<Module> modules = new ArrayList<>();
    for (int i = 0; i < files.length; i++) modules.add(new Module(names.get(i), files[i]));
    return new Graph(source.commit(), prefix, modules,
        counts.entrySet().stream().map(e -> new Edge(e.getKey().get(0), e.getKey().get(1), e.getValue()[0], examples.get(e.getKey()))).toList());
  }

  private static Set<String> names(List<String> paths, String prefix, int depth) {
    Set<String> names = new TreeSet<>();
    for (String path : paths) names.add(module(path, prefix, depth));
    return names;
  }

  /** The file itself when it lies at most {@code depth} levels down, otherwise the folder at that depth. */
  private static String module(String path, String prefix, int depth) {
    String[] parts = path.substring(prefix.length()).split("/");
    return parts.length <= depth ? String.join("/", parts) : String.join("/", List.of(parts).subList(0, depth)) + "/";
  }

  static Map<String, Set<String>> imports(Map<String, String> files) {
    Map<String, String> python = new HashMap<>();
    Map<String, String> java = new HashMap<>();
    Map<String, String> crates = new HashMap<>();
    for (String path : files.keySet()) {
      if (isTest(path)) continue;
      if (path.endsWith(".py")) {
        String root = path.contains("/") ? path.substring(0, path.lastIndexOf('/') + 1) : "";
        while (!root.isEmpty() && files.containsKey(root + "__init__.py")) root = root.substring(0, root.lastIndexOf('/', root.length() - 2) + 1);
        String name = path.substring(root.length(), path.length() - 3).replace('/', '.');
        python.putIfAbsent(name.endsWith(".__init__") ? name.substring(0, name.length() - 9) : name, path);
      } else if (path.endsWith(".java")) {
        int at = path.lastIndexOf("java/");
        java.put(path.substring(at < 0 ? 0 : at + 5, path.length() - 5).replace('/', '.'), path);
      } else if (path.endsWith("/src/lib.rs")) {
        String crate = path.substring(0, path.length() - 11);
        crates.put(crate.substring(crate.lastIndexOf('/') + 1).replace('-', '_'), crate + "/src/");
      }
    }
    Map<String, Set<String>> found = new TreeMap<>();
    files.forEach((path, text) -> {
      String kind = path.substring(path.lastIndexOf('.') + 1);
      if (isTest(path) || !Set.of("py", "ts", "tsx", "js", "jsx", "mjs", "java", "rs").contains(kind)) return;
      Set<String> targets = new TreeSet<>();
      switch (kind) {
        case "py" -> python(path, text, python, targets);
        case "java" -> all(JAVA, text, match -> {
          for (String name = match.group(1); name.contains("."); name = name.substring(0, name.lastIndexOf('.'))) {
            if (java.containsKey(name)) {
              targets.add(java.get(name));
              break;
            }
          }
        });
        case "rs" -> all(RUST, text, match -> rust(path, match.group(1), match.group(2), files, crates).ifPresent(targets::add));
        default -> all(SCRIPT, text, match -> script(path, match.group(1), files).ifPresent(targets::add));
      }
      targets.remove(path);
      found.put(path, targets);
    });
    return found;
  }

  private static void all(Pattern pattern, String text, java.util.function.Consumer<Matcher> use) {
    for (Matcher match = pattern.matcher(text); match.find(); ) use.accept(match);
  }

  private static void python(String path, String text, Map<String, String> modules, Set<String> targets) {
    String own = modules.entrySet().stream().filter(e -> e.getValue().equals(path)).map(Map.Entry::getKey).findFirst().orElse("");
    all(PYTHON, text, match -> {
      if (match.group(3) != null) {
        for (String name : match.group(3).split(",")) longest(name.trim().split("\\s")[0], modules).ifPresent(targets::add);
        return;
      }
      String from = match.group(1);
      int dots = 0;
      while (dots < from.length() && from.charAt(dots) == '.') dots++;
      String base = from.substring(dots);
      if (dots > 0) {
        List<String> parts = new ArrayList<>(own.isEmpty() ? List.of() : List.of(own.split("\\.")));
        int up = path.endsWith("__init__.py") ? dots - 1 : dots;
        if (up > parts.size()) return;
        String parent = String.join(".", parts.subList(0, parts.size() - up));
        base = base.isEmpty() ? parent : parent.isEmpty() ? base : parent + "." + base;
      }
      for (String name : match.group(2).replaceAll("[()]", "").split(",")) {
        if (name.isBlank()) continue;
        String full = base + "." + name.trim().split("\\s")[0];
        Optional.ofNullable(modules.get(full)).or(() -> longest(full, modules)).ifPresent(targets::add);
      }
    });
  }

  private static Optional<String> longest(String name, Map<String, String> modules) {
    for (String at = name; ; at = at.substring(0, at.lastIndexOf('.'))) {
      if (modules.containsKey(at)) return Optional.of(modules.get(at));
      if (!at.contains(".")) return Optional.empty();
    }
  }

  private static Optional<String> script(String path, String target, Map<String, String> files) {
    List<String> bases = new ArrayList<>();
    if (target.startsWith(".")) {
      bases.add(normal((path.contains("/") ? path.substring(0, path.lastIndexOf('/') + 1) : "") + target));
    } else if (target.startsWith("@/")) {
      int at = path.lastIndexOf("src/");
      if (at >= 0) bases.add(path.substring(0, at + 4) + target.substring(2));
    }
    for (String base : bases) {
      for (String end : List.of("", ".ts", ".tsx", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js")) {
        if (files.containsKey(base + end)) return Optional.of(base + end);
      }
    }
    return Optional.empty();
  }

  private static Optional<String> rust(String path, String first, String rest, Map<String, String> files, Map<String, String> crates) {
    int at = path.lastIndexOf("src/");
    String root = first.equals("crate") ? at < 0 ? null : path.substring(0, at + 4) : crates.get(first);
    if (root == null) return Optional.empty();
    for (String inner = rest.replace("::", "/").replaceFirst("^/", ""); !inner.isEmpty(); inner = inner.contains("/") ? inner.substring(0, inner.lastIndexOf('/')) : "") {
      if (files.containsKey(root + inner + ".rs")) return Optional.of(root + inner + ".rs");
      if (files.containsKey(root + inner + "/mod.rs")) return Optional.of(root + inner + "/mod.rs");
    }
    return files.containsKey(root + "lib.rs") ? Optional.of(root + "lib.rs") : Optional.empty();
  }

  private static String normal(String path) {
    List<String> parts = new ArrayList<>();
    for (String part : path.split("/")) {
      if (part.equals("..")) {
        if (!parts.isEmpty()) parts.remove(parts.size() - 1);
      } else if (!part.equals(".") && !part.isEmpty()) {
        parts.add(part);
      }
    }
    return String.join("/", parts);
  }

  // ------------------------------------------------------------ requirements

  record Clause(String key, String text) {}

  private static final Pattern SPEC = Pattern.compile("(?:^|.*/)changes/([^/]+)/spec\\.md");
  private static final Pattern NUMBERED = Pattern.compile("\\b(REQ-\\d{1,5})\\b\\W*(.*)");

  /** The clauses of every {@code changes/<id>/spec.md}. A clause without a number gets the next free one of its file. */
  static List<Clause> clauses(Map<String, String> files) {
    List<Clause> found = new ArrayList<>();
    files.forEach((path, text) -> {
      Matcher spec = SPEC.matcher(path);
      if (!spec.matches()) return;
      Map<String, String> clauses = new LinkedHashMap<>();
      List<String> without = new ArrayList<>();
      for (String line : text.lines().map(String::trim).toList()) {
        Matcher numbered = NUMBERED.matcher(line);
        if (numbered.find()) clauses.putIfAbsent(numbered.group(1), numbered.group(2).replaceAll("^[*_\\s]+|[*_\\s]+$", ""));
        else if (line.matches(".*\\bSHALL\\b.*")) without.add(line.replaceFirst("^([-*•]|\\d+[.)])\\s+", ""));
      }
      int next = 1;
      for (String clause : without) {
        while (clauses.containsKey("REQ-%03d".formatted(next))) next++;
        clauses.put("REQ-%03d".formatted(next), clause);
      }
      clauses.forEach((id, clause) -> found.add(new Clause(spec.group(1) + "/" + id, clause)));
    });
    return found;
  }

  /** Files that name the requirement: its number together with its change. */
  static Set<String> mentions(Map<String, String> files, String key) {
    int cut = key.lastIndexOf('/');
    if (cut < 1) return Set.of();
    Pattern number = Pattern.compile("(?<![\\w-])" + Pattern.quote(key.substring(cut + 1)) + "(?!\\w)");
    String change = key.substring(0, cut);
    Set<String> found = new LinkedHashSet<>();
    files.forEach((path, text) -> {
      if (!path.endsWith(".md") && text.contains(change) && number.matcher(text).find()) found.add(path);
    });
    return found;
  }

  // ----------------------------------------------------------------- digests

  /** Digest of a file, or of one symbol in it ({@code path#symbol}). Empty when it is not there. */
  public static Optional<String> digest(Map<String, String> files, String reference) {
    int cut = reference.indexOf('#');
    String text = files.get(cut < 0 ? reference : reference.substring(0, cut));
    if (text == null) return Optional.empty();
    return (cut < 0 ? Optional.of(text) : block(text, reference.substring(cut + 1))).map(SweSource::sha256);
  }

  private static final String DECLARES = "(?:\\b(?:def|class|fn|func|function|struct|enum|trait|interface|record|type|const|let|var|mod|impl)\\s+%1$s\\b"
      + "|^\\s*(?:(?:public|private|protected|static|final|abstract|async|override|synchronized)\\s+)+[\\w<>\\[\\],.? ]*\\b%1$s\\s*\\()";

  /** From the line that declares the symbol to the next line that is indented no deeper. */
  static Optional<String> block(String text, String symbol) {
    if (!symbol.matches("[\\w$]{1,200}")) return Optional.empty();
    Pattern declares = Pattern.compile(DECLARES.formatted(Pattern.quote(symbol)));
    List<String> lines = text.lines().map(String::stripTrailing).toList();
    for (int start = 0; start < lines.size(); start++) {
      if (!declares.matcher(lines.get(start)).find()) continue;
      int depth = indent(lines.get(start));
      int end = start + 1;
      while (end < lines.size()) {
        String line = lines.get(end);
        if (!line.isEmpty() && indent(line) <= depth && !line.strip().matches("[)\\]}>].*|\\{|where\\b.*|->.*")) break;
        end++;
      }
      return Optional.of(String.join("\n", lines.subList(start, end)).stripTrailing());
    }
    return Optional.empty();
  }

  private static int indent(String line) {
    return line.length() - line.stripLeading().length();
  }

  static String sha256(String text) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
}
