package com.modulo.garden;

import java.math.BigInteger;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** What may never leave with a public page: credentials stop the page, contact data is blanked. */
final class GardenRedaction {
  static final String REDACTED = "(redacted)";

  private static final Map<String, Pattern> SECRETS = new LinkedHashMap<>();
  static {
    SECRETS.put("private key", Pattern.compile("-----BEGIN [A-Z ]*PRIVATE KEY"));
    SECRETS.put("AWS key", Pattern.compile("\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b"));
    SECRETS.put("GitHub token", Pattern.compile("\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})"));
    SECRETS.put("API key", Pattern.compile("\\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|\\bxox[abeprs]-[A-Za-z0-9-]{10,}|\\bAIza[0-9A-Za-z_-]{30,}|\\bglpat-[A-Za-z0-9_-]{16,}"));
    SECRETS.put("signed token", Pattern.compile("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]*"));
    SECRETS.put("credentials in a URL", Pattern.compile("\\b[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s/:@]+:[^\\s/@]+@"));
    SECRETS.put("password or key assignment", Pattern.compile(
        "(?i)(?:password|passwd|passwort|passphrase|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key)[\"'`]?\\s*[:=]\\s*[\"'`]?[^\\s\"'`]{6,}"));
  }

  private static final Pattern EMAIL = Pattern.compile("(?i)(?:mailto:)?[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}");
  private static final Pattern PHONE = Pattern.compile("(?<![\\w+])\\+\\d[\\d ()/.-]{6,18}\\d(?!\\w)");
  private static final Pattern IBAN = Pattern.compile("\\b[A-Z]{2}\\d{2}(?: ?[A-Z0-9]){11,30}\\b");

  private GardenRedaction() {}

  /** Names of the kinds of credentials in the text; never the credentials themselves. */
  static List<String> secrets(String text) {
    return SECRETS.entrySet().stream().filter(e -> e.getValue().matcher(text).find()).map(Map.Entry::getKey).toList();
  }

  static boolean hasContactData(String text) {
    return !blankContactData(text).equals(text);
  }

  static String blankContactData(String text) {
    String result = EMAIL.matcher(text).replaceAll(REDACTED);
    result = PHONE.matcher(result).replaceAll(REDACTED);
    return IBAN.matcher(result).replaceAll(match -> isIban(match.group()) ? REDACTED : java.util.regex.Matcher.quoteReplacement(match.group()));
  }

  private static boolean isIban(String text) {
    String compact = text.replace(" ", "");
    if (compact.length() < 15 || compact.length() > 34) return false;
    var digits = new StringBuilder();
    for (char c : (compact.substring(4) + compact.substring(0, 4)).toCharArray()) digits.append(Character.getNumericValue(c));
    return new BigInteger(digits.toString()).mod(BigInteger.valueOf(97)).intValue() == 1;
  }
}
