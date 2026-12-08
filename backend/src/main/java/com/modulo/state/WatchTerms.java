package com.modulo.state;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * A topic watchlist's keywords, matched as the watchlists page does (frontend awareness/watchMatch.ts; change
 * both together): whole words with an optional plural or possessive s; a single capitalised word needs a capital
 * in the text, an all-caps one must be all caps; lowercase words and phrases ignore case; a trailing * matches
 * word beginnings. An excluded keyword rules the text out.
 */
final class WatchTerms {
  private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;
  private static final Pattern ALL_CAPS = Pattern.compile("(?=.*\\p{Lu}.*\\p{Lu})[^\\p{Ll}]+");

  private record Term(String text, Pattern pattern, boolean needsCapital) {
    boolean in(String haystack) {
      Matcher matcher = pattern.matcher(haystack);
      while (matcher.find()) if (!needsCapital || Character.isUpperCase(matcher.group().codePointAt(0))) return true;
      return false;
    }
  }

  private final String name;
  private final List<Term> terms;
  private final List<Term> excluded;

  WatchTerms(String name, List<String> terms, List<String> excluded) {
    this.name = name;
    this.terms = compile(terms);
    this.excluded = compile(excluded);
  }

  String name() { return name; }

  /** The first keyword the text contains, or null. */
  String match(String text) {
    for (Term term : terms) if (term.in(text)) return excluded.stream().anyMatch(other -> other.in(text)) ? null : term.text();
    return null;
  }

  private static List<Term> compile(List<String> terms) {
    return terms.stream().map(WatchTerms::compile).filter(java.util.Objects::nonNull).toList();
  }

  private static Term compile(String term) {
    String raw = term.strip();
    boolean open = raw.endsWith("*");
    String core = open ? raw.substring(0, raw.length() - 1).strip() : raw;
    if (core.isEmpty()) return null;
    String[] words = core.split("\\s+");
    boolean allCaps = words.length == 1 && ALL_CAPS.matcher(core).matches();
    String body = String.join("\\s+", java.util.Arrays.stream(words).map(Pattern::quote).toList());
    String tail = open ? "[\\p{L}\\p{N}_]*" : "(?:['’]?s)?(?![\\p{L}\\p{N}_])";
    return new Term(raw, Pattern.compile("(?<![\\p{L}\\p{N}_])" + body + tail, allCaps ? 0 : FLAGS),
        words.length == 1 && !allCaps && Character.isUpperCase(core.codePointAt(0)));
  }
}
