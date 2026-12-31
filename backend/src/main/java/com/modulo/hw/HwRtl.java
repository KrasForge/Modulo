package com.modulo.hw;

import com.modulo.swe.SweProblem;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What the text of VHDL and Verilog shows without elaborating it: modules, instances, clocks, and places that deserve a look. It does
 * not know types, generics or generate loops, so everything it finds is a candidate and never a verdict.
 */
final class HwRtl {
  private static final int MOST = 200;
  private static final int MOST_BODY = 400_000;

  record Instance(String name, String of, Map<String, String> ports) {}

  record Finding(String rule, String place, String text) {}

  record Module(String name, String file, List<String> clocks, List<Instance> instances, List<Finding> findings) {}

  record Source(String file, List<Module> modules) {}

  record Coupling(int a, int b, String kind, List<String> signals) {}

  /** The instances inside one module and what they share. */
  record Matrix(String top, List<String> tops, List<String> blocks, List<String> modules, List<String> clocks, List<Coupling> couplings) {}

  private HwRtl() {}

  static boolean isRtl(String path) {
    return path.matches("(?i).*\\.(vhdl?|s?v)$");
  }

  static Source read(String file, String text) {
    if (!isRtl(file)) throw HwReports.unreadable("not_vhdl_or_verilog");
    if (text.length() > MOST_BODY) throw new SweProblem(413, "report_too_large");
    return new Source(file, file.toLowerCase(Locale.ROOT).matches(".*\\.vhdl?$") ? vhdl(file, text) : verilog(file, text));
  }

  /** Comments and strings become spaces, so that a position still tells the line. */
  private static String blank(String text, String pattern) {
    return Pattern.compile(pattern).matcher(text).replaceAll(found -> found.group().replaceAll("[^\\n]", " "));
  }

  private static String at(String file, String text, int position) {
    return file + ":" + (1 + text.substring(0, position).chars().filter(c -> c == '\n').count());
  }

  /** A stretch of code with the clock that it runs on, or none for combinational code. */
  private record Block(int start, String body, String clock, boolean asyncReset) {}

  // -------------------------------------------------------------------- VHDL

  private static final Pattern ENTITY = Pattern.compile("(?i)\\bentity\\s+(\\w+)\\s+is\\b");
  private static final Pattern ARCHITECTURE = Pattern.compile("(?i)\\barchitecture\\s+(\\w+)\\s+of\\s+(\\w+)\\s+is\\b");
  private static final Pattern VHDL_INSTANCE = Pattern.compile("(?i)\\b(\\w+)\\s*:\\s*(?:entity\\s+(?:\\w+\\.)?|component\\s+)?(\\w+)(?:\\s*\\(\\s*\\w+\\s*\\))?\\s+(generic\\s+map|port\\s+map)\\s*\\(");
  private static final Pattern PROCESS = Pattern.compile("(?i)\\bprocess\\b([\\s\\S]*?)\\bend\\s+process\\b");
  private static final Pattern EDGE = Pattern.compile("(?i)\\b(?:rising|falling)_edge\\s*\\(\\s*(\\w+)\\s*\\)|\\b(\\w+)'event\\b");
  private static final Pattern VHDL_ASSIGN = Pattern.compile("(?im)(?:^|;|\\bthen\\b|\\belse\\b|\\bbegin\\b|\\bloop\\b|=>)\\s*(\\w+)\\s*(?:\\([^;<]*?\\))?(?:\\.\\w+)*\\s*<=\\s*([^;]*);");

  private static List<Module> vhdl(String file, String text) {
    String code = blank(text, "--[^\\n]*|\"[^\"\\n]*\"");
    List<Module> found = new ArrayList<>();
    Matcher architecture = ARCHITECTURE.matcher(code);
    Set<String> built = new TreeSet<>();
    while (architecture.find()) {
      int end = end(code, "(?i)\\barchitecture\\s+\\w+\\s+of\\b", architecture.end());
      String body = code.substring(architecture.start(), end);
      int offset = architecture.start();
      List<Instance> instances = new ArrayList<>();
      Matcher one = VHDL_INSTANCE.matcher(body);
      while (one.find()) {
        int open = one.end() - 1;
        if (one.group(3).toLowerCase(Locale.ROOT).startsWith("generic")) {
          Matcher ports = Pattern.compile("(?i)\\G\\s*port\\s+map\\s*\\(").matcher(body);
          if (!ports.find(close(body, open) + 1)) continue;
          open = ports.end() - 1;
        }
        instances.add(new Instance(one.group(1), one.group(2).toLowerCase(Locale.ROOT), ports(body.substring(open + 1, close(body, open)), "\\s*(\\w+)(?:\\([^=]*\\))?\\s*=>\\s*([\\s\\S]*)")));
      }
      List<Block> blocks = new ArrayList<>();
      StringBuilder outside = new StringBuilder(body);
      Matcher process = PROCESS.matcher(body);
      while (process.find()) {
        String inner = process.group(1);
        Matcher edge = EDGE.matcher(inner);
        String clock = edge.find() ? edge.group(1) != null ? edge.group(1) : edge.group(2) : null;
        boolean async = clock != null && Pattern.compile("(?i)\\bif\\b[^;]*\\bthen\\b[\\s\\S]*?\\belsif\\b[^;]*\\b(rising|falling)_edge").matcher(inner).find()
            && !Pattern.compile("(?i)^[\\s\\S]*?\\bif\\s*\\(?\\s*(rising|falling)_edge").matcher(inner.substring(0, edge.end())).find();
        blocks.add(new Block(offset + process.start(1), inner, clock, async));
        for (int i = process.start(); i < process.end(); i++) if (outside.charAt(i) != '\n') outside.setCharAt(i, ' ');
      }
      int begin = body.toLowerCase(Locale.ROOT).indexOf("begin");
      List<Finding> findings = new ArrayList<>();
      review(file, text, blocks, VHDL_ASSIGN, findings);
      loops(file, text, offset + Math.max(0, begin), outside.substring(Math.max(0, begin)), VHDL_ASSIGN, findings);
      unlocked(file, text, code, offset, end, findings);
      String name = architecture.group(2).toLowerCase(Locale.ROOT);
      built.add(name);
      found.add(new Module(name, file, clocks(blocks), instances, findings));
    }
    Matcher entity = ENTITY.matcher(code);
    while (entity.find()) if (built.add(entity.group(1).toLowerCase(Locale.ROOT))) found.add(new Module(entity.group(1).toLowerCase(Locale.ROOT), file, List.of(), List.of(), List.of()));
    return found;
  }

  private static int end(String code, String next, int from) {
    Matcher following = Pattern.compile(next).matcher(code);
    return following.find(from) ? following.start() : code.length();
  }

  // ----------------------------------------------------------------- Verilog

  private static final Pattern MODULE = Pattern.compile("\\bmodule\\s+(\\w+)([\\s\\S]*?)\\bendmodule\\b");
  private static final Pattern VERILOG_INSTANCE = Pattern.compile("(?m)(?:^|;|\\bend\\b)\\s*(\\w+)\\s*(#\\s*\\()?");
  private static final Pattern ALWAYS = Pattern.compile("\\balways(_ff|_comb|_latch)?\\b\\s*(?:@\\s*(\\*|\\([^)]*\\)))?");
  private static final Pattern SENSITIVE = Pattern.compile("\\b(?:pos|neg)edge\\s+(\\w+)");
  private static final Pattern VERILOG_ASSIGN = Pattern.compile("(?m)(?:^|;|\\)|\\bbegin\\b|\\belse\\b|:|\\bassign\\b)\\s*(?:assign\\s+)?(\\w+)\\s*(?:\\[[^\\]]*\\]\\s*)*(?:\\.\\w+)*\\s*<?=(?!=)\\s*([^;]*);");
  private static final Set<String> KEYWORDS = Set.of("module", "input", "output", "inout", "wire", "reg", "logic", "assign", "always", "always_ff", "always_comb", "always_latch", "begin", "end", "if",
      "else", "case", "casez", "casex", "endcase", "for", "generate", "endgenerate", "parameter", "localparam", "initial", "assert", "assume", "cover", "function", "endfunction", "return", "typedef",
      "genvar", "integer", "int", "bit", "property", "endproperty", "unique", "priority", "default", "import", "posedge", "negedge", "or", "and", "not", "signal", "then", "elsif", "when", "others",
      "downto", "to", "process", "is", "loop", "in", "out", "std_logic", "std_logic_vector", "unsigned", "signed", "resize", "to_unsigned", "to_signed", "to_integer", "rising_edge", "falling_edge");

  private static List<Module> verilog(String file, String text) {
    String code = blank(text, "//[^\\n]*|/\\*[\\s\\S]*?\\*/|\"[^\"\\n]*\"");
    List<Module> found = new ArrayList<>();
    Matcher module = MODULE.matcher(code);
    while (module.find()) {
      String body = module.group(2);
      int offset = module.start(2);
      List<Instance> instances = new ArrayList<>();
      Matcher one = VERILOG_INSTANCE.matcher(body);
      for (int from = 0; one.find(from); from = Math.max(one.end(1), from + 1)) {
        if (KEYWORDS.contains(one.group(1))) continue;
        int next = one.group(2) == null ? one.end(1) : close(body, one.end(2) - 1) + 1;
        Matcher name = Pattern.compile("\\G\\s*(\\w+)\\s*(?:\\[[^\\]]*\\]\\s*)?\\(").matcher(body);
        if (next > body.length() || !name.find(next) || KEYWORDS.contains(name.group(1))) continue;
        int open = name.end() - 1;
        int close = close(body, open);
        instances.add(new Instance(name.group(1), one.group(1), ports(body.substring(open + 1, close), "\\s*\\.(\\w+)\\s*\\(([\\s\\S]*)\\)\\s*")));
        from = close;
      }
      List<Block> blocks = new ArrayList<>();
      StringBuilder outside = new StringBuilder(body);
      Matcher always = ALWAYS.matcher(body);
      while (always.find()) {
        int end = statement(body, always.end());
        String sensitive = String.valueOf(always.group(2));
        List<String> edges = SENSITIVE.matcher(sensitive).results().map(match -> match.group(1)).toList();
        String clock = edges.stream().filter(name -> !name.toLowerCase(Locale.ROOT).matches(".*(rst|reset|clear|set).*")).findFirst().orElse(edges.isEmpty() ? null : edges.get(0));
        String inner = body.substring(always.end(), end);
        blocks.add(new Block(offset + always.end(), inner, clock, edges.size() > 1));
        for (int i = always.start(); i < end; i++) if (outside.charAt(i) != '\n') outside.setCharAt(i, ' ');
      }
      List<Finding> findings = new ArrayList<>();
      review(file, text, blocks, VERILOG_ASSIGN, findings);
      cases(file, text, offset, body, findings);
      loops(file, text, offset, outside.toString().replaceAll("(?<=[;\\n])([^;]*?)(?=\\bassign\\b)", "$1"), Pattern.compile("\\bassign\\s+(\\w+)\\s*(?:\\[[^\\]]*\\]\\s*)*=\\s*([^;]*);"), findings);
      unlocked(file, text, code, offset, module.end(), findings);
      found.add(new Module(module.group(1), file, clocks(blocks), instances, findings));
    }
    return found;
  }

  /** Where the statement that starts here ends: at its semicolon, or at the end of its begin block. */
  private static int statement(String body, int from) {
    Matcher word = Pattern.compile("\\b(begin|end|case[xz]?|endcase)\\b|;").matcher(body);
    int depth = 0;
    int at = from;
    while (word.find(at)) {
      at = word.end();
      String found = word.group();
      if (found.equals("begin") || found.startsWith("case")) depth++;
      else if (found.equals(";")) {
        if (depth == 0 && !Pattern.compile("\\G\\s*else\\b").matcher(body).region(at, body.length()).lookingAt()) return at;
      } else if (--depth <= 0 && !Pattern.compile("\\s*else\\b").matcher(body).region(at, body.length()).lookingAt()) return at;
    }
    return body.length();
  }

  private static void cases(String file, String text, int offset, String body, List<Finding> findings) {
    Matcher one = Pattern.compile("(\\bunique\\s+|\\bpriority\\s+)?\\bcase[xz]?\\s*\\(([^\\n]*)\\)([\\s\\S]*?)\\bendcase\\b").matcher(body);
    while (one.find()) {
      if (one.group(1) == null && !one.group(3).matches("[\\s\\S]*\\bdefault\\b[\\s\\S]*")) {
        add(findings, "fsm_default", at(file, text, offset + one.start()), "case (" + one.group(2).trim() + ") has no default");
      }
    }
  }

  // ------------------------------------------------------------------ shared

  private static int close(String body, int open) {
    int depth = 0;
    for (int i = open; i < body.length(); i++) {
      if (body.charAt(i) == '(') depth++;
      else if (body.charAt(i) == ')' && --depth == 0) return i;
    }
    return body.length();
  }

  private static Map<String, String> ports(String list, String pattern) {
    Map<String, String> ports = new LinkedHashMap<>();
    int depth = 0;
    int from = 0;
    Pattern one = Pattern.compile(pattern);
    for (int i = 0; i <= list.length(); i++) {
      char c = i == list.length() ? ',' : list.charAt(i);
      if (c == '(' || c == '[' || c == '{') depth++;
      else if (c == ')' || c == ']' || c == '}') depth--;
      else if (c == ',' && depth <= 0) {
        Matcher port = one.matcher(list.substring(from, i));
        from = i + 1;
        if (!port.matches()) continue;
        Matcher signal = Pattern.compile("[A-Za-z_]\\w*").matcher(port.group(2));
        if (signal.find() && !signal.group().equalsIgnoreCase("open")) ports.put(port.group(1).toLowerCase(Locale.ROOT), signal.group().toLowerCase(Locale.ROOT));
      }
    }
    return ports;
  }

  private static List<String> clocks(List<Block> blocks) {
    return blocks.stream().map(Block::clock).filter(java.util.Objects::nonNull).map(one -> one.toLowerCase(Locale.ROOT)).distinct().sorted().toList();
  }

  private static Set<String> words(String text) {
    Set<String> words = new LinkedHashSet<>();
    // A member behind a dot and an attribute behind a tick are no signals of their own.
    Matcher word = Pattern.compile("(?<![.'\\w])[A-Za-z_]\\w*(?![\\w'])").matcher(text);
    while (word.find()) if (!KEYWORDS.contains(word.group().toLowerCase(Locale.ROOT))) words.add(word.group().toLowerCase(Locale.ROOT));
    return words;
  }

  private static void add(List<Finding> findings, String rule, String place, String text) {
    if (findings.size() < MOST) findings.add(new Finding(rule, place, text));
  }

  /** Crossings between clocks, latches and asynchronous resets inside one module. */
  private static void review(String file, String text, List<Block> blocks, Pattern assign, List<Finding> findings) {
    Map<String, String> drivenIn = new TreeMap<>();
    for (Block block : blocks) {
      if (block.clock() == null) continue;
      Matcher one = assign.matcher(block.body());
      for (int from = 0; one.find(from); from = one.end() - 1) drivenIn.putIfAbsent(one.group(1).toLowerCase(Locale.ROOT), block.clock().toLowerCase(Locale.ROOT));
    }
    for (Block block : blocks) {
      if (block.clock() == null) {
        latch(file, text, block, assign, findings);
        continue;
      }
      if (block.asyncReset()) add(findings, "async_reset", at(file, text, block.start()), "The reset of the logic on " + block.clock() + " is asynchronous. Its release has to be synchronised to the clock");
      String clock = block.clock().toLowerCase(Locale.ROOT);
      Set<String> synchronised = synchronisers(block, assign);
      for (String word : words(block.body())) {
        String from = drivenIn.get(word);
        if (from == null || from.equals(clock)) continue;
        boolean safe = synchronised.contains(word);
        add(findings, safe ? "cdc_synchronised" : "cdc", at(file, text, block.start()),
            word + " is written on " + from + " and read on " + clock + (safe ? " through a shift register" : synchronised.isEmpty() ? " without a synchroniser" : " beside a synchronised flag"));
      }
    }
  }

  /** Signals that only enter a shift register: {@code sync <= sync(1 downto 0) & flag} or {@code sync <= {sync[0], flag}}. */
  private static Set<String> synchronisers(Block block, Pattern assign) {
    Set<String> found = new TreeSet<>();
    Matcher one = assign.matcher(block.body());
    for (int from = 0; one.find(from); from = one.end() - 1) {
      String target = one.group(1).toLowerCase(Locale.ROOT);
      Set<String> read = words(one.group(2));
      if (read.contains(target) && read.size() == 2 && one.group(2).matches("[\\s\\S]*[&{][\\s\\S]*")) read.stream().filter(word -> !word.equals(target)).forEach(found::add);
    }
    return found;
  }

  private static void latch(String file, String text, Block block, Pattern assign, List<Finding> findings) {
    Matcher branch = Pattern.compile("(?i)\\b(if|case[xz]?)\\b").matcher(block.body());
    if (!branch.find() || Pattern.compile("(?i)\\belse\\b|\\bdefault\\b|\\bothers\\b").matcher(block.body()).find() || Pattern.compile("(?i)\\bwait\\b").matcher(block.body()).find()) return;
    Set<String> before = new TreeSet<>();
    Matcher one = assign.matcher(block.body());
    for (int from = 0; one.find(from); from = one.end() - 1) {
      String target = one.group(1).toLowerCase(Locale.ROOT);
      if (one.start(1) < branch.start()) before.add(target);
      else if (before.add(target)) add(findings, "latch", at(file, text, block.start() + one.start(1)), target + " keeps its value when no branch is taken");
    }
  }

  /** Signals outside of any process that depend on themselves. */
  private static void loops(String file, String text, int offset, String body, Pattern assign, List<Finding> findings) {
    Map<String, Set<String>> reads = new TreeMap<>();
    Map<String, Integer> places = new TreeMap<>();
    Matcher one = assign.matcher(body);
    for (int from = 0; one.find(from); from = one.end() - 1) {
      String target = one.group(1).toLowerCase(Locale.ROOT);
      // Single bits of a vector may depend on other bits, as in every ripple chain.
      if (body.substring(one.end(1), one.start(2)).matches("[\\s\\S]*[(\\[][\\s\\S]*")) continue;
      reads.computeIfAbsent(target, k -> new TreeSet<>()).addAll(words(one.group(2)));
      places.putIfAbsent(target, one.start(1));
    }
    for (String start : reads.keySet()) {
      Set<String> seen = new TreeSet<>();
      List<String> open = new ArrayList<>(reads.get(start));
      boolean loop = false;
      while (!open.isEmpty() && !loop) {
        String next = open.remove(open.size() - 1);
        loop = next.equals(start);
        if (seen.add(next)) open.addAll(reads.getOrDefault(next, Set.of()));
      }
      if (loop) add(findings, "comb_loop", at(file, text, offset + places.get(start)), start + " depends on itself without a register");
    }
  }

  private static final Pattern UNLOCKED = Pattern.compile("(?i)\\b(\\w*(?:debug_unlock|dbg_unlock|jtag_en|jtag_enable|debug_en|debug_enable|scan_en|test_mode|testmode)\\w*)\\s*(?:<=|:=|=>|=(?!=)|\\()\\s*(?:'1'|1'b1|true\\b|\\(others\\s*=>\\s*'1'\\))");

  private static void unlocked(String file, String text, String code, int from, int to, List<Finding> findings) {
    Matcher one = UNLOCKED.matcher(code).region(from, to);
    while (one.find()) add(findings, "debug_unlock", at(file, text, one.start()), one.group(1) + " is tied to one");
  }

  // ------------------------------------------------------------------ matrix

  /** What the instances of one module share. Two instances on different clocks that share a signal cross a clock boundary. */
  static Matrix matrix(Collection<Module> all, String wanted) {
    Map<String, Module> modules = new TreeMap<>();
    all.forEach(one -> modules.merge(one.name().toLowerCase(Locale.ROOT), one, (a, b) -> a.instances().size() >= b.instances().size() ? a : b));
    List<String> tops = modules.values().stream().filter(one -> one.instances().size() > 1)
        .sorted((a, b) -> b.instances().size() - a.instances().size()).map(Module::name).toList();
    Module top = wanted != null && modules.containsKey(wanted.toLowerCase(Locale.ROOT)) ? modules.get(wanted.toLowerCase(Locale.ROOT)) : tops.isEmpty() ? null : modules.get(tops.get(0).toLowerCase(Locale.ROOT));
    if (top == null) return new Matrix(null, tops, List.of(), List.of(), List.of(), List.of());
    List<Instance> blocks = top.instances().stream().limit(40).toList();
    List<Set<String>> clocks = new ArrayList<>();
    for (Instance one : blocks) {
      Set<String> own = new TreeSet<>();
      Module inside = modules.get(one.of().toLowerCase(Locale.ROOT));
      one.ports().forEach((port, signal) -> {
        if (inside != null && inside.clocks().contains(port) || port.matches(".*(clk|clock).*")) own.add(signal);
      });
      clocks.add(own);
    }
    List<Coupling> couplings = new ArrayList<>();
    for (int a = 0; a < blocks.size(); a++) {
      for (int b = a + 1; b < blocks.size(); b++) {
        Set<String> shared = new TreeSet<>(blocks.get(a).ports().values());
        shared.retainAll(new TreeSet<>(blocks.get(b).ports().values()));
        shared.removeAll(clocks.get(a));
        shared.removeAll(clocks.get(b));
        shared.removeIf(one -> one.matches(".*(rst|reset).*|true|false|others"));
        if (shared.isEmpty()) continue;
        boolean known = !clocks.get(a).isEmpty() && !clocks.get(b).isEmpty();
        boolean crossing = known && java.util.Collections.disjoint(clocks.get(a), clocks.get(b));
        couplings.add(new Coupling(a, b, crossing ? "cdc" : "bus", shared.stream().limit(40).toList()));
      }
    }
    return new Matrix(top.name(), tops, blocks.stream().map(Instance::name).toList(), blocks.stream().map(Instance::of).toList(),
        clocks.stream().map(one -> String.join(", ", one)).toList(), couplings);
  }
}
