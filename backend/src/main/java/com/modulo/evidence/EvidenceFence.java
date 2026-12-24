package com.modulo.evidence;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/** A {@code noesis-evidence} block in a note: a line {@code claim: …} and, if wanted, {@code area: …}. */
record EvidenceFence(String claim, String area) {
  static final String LANGUAGE = "noesis-evidence";
  private static final Pattern BLOCK = Pattern.compile("^ {0,3}```" + LANGUAGE + "[^\\S\\n]*\\n(.*?)^ {0,3}```", Pattern.DOTALL | Pattern.MULTILINE);

  static List<EvidenceFence> in(String note) {
    var found = new ArrayList<EvidenceFence>();
    var blocks = BLOCK.matcher(note.replace("\r\n", "\n"));
    while (blocks.find()) {
      String claim = "", area = "";
      for (String line : blocks.group(1).split("\n")) {
        if (line.strip().startsWith("claim:")) claim = line.strip().substring(6).strip();
        if (line.strip().startsWith("area:")) area = line.strip().substring(5).strip();
      }
      if (!claim.isEmpty()) found.add(new EvidenceFence(claim, area));
    }
    return found;
  }
}
