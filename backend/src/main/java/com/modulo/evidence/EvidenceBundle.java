package com.modulo.evidence;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.blueprint.approval.ApprovalService;
import com.modulo.integrations.praxis.PraxisEvidence;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/** A {@code noesis.evidence-bundle-v1}: an answer about a claim with the whole text of what it cites. */
public final class EvidenceBundle {
  static final String SCHEMA = "noesis.evidence-bundle-v1";
  private static final int CONTEXT = 160;

  /** One quote. Offsets count Unicode code points of the document, as in Noesis. */
  public record Citation(String pubId, String sourceKey, String title, String url, String publisher, int revision, String recordedAt,
      String stance, int startChar, int endChar, String before, String quote, String after) {}

  private EvidenceBundle() {}

  /** Throws if a digest or a quote is not right. Whether the verdict follows is what {@code noesis verify-bundle} checks. */
  public static List<Citation> verify(JsonNode bundle) {
    require(SCHEMA.equals(bundle.path("schema").asText()), "it has another format");
    var content = bundle.deepCopy();
    ((com.fasterxml.jackson.databind.node.ObjectNode) content).remove("bundle_sha256");
    require(PraxisEvidence.digest(content).equals(bundle.path("bundle_sha256").asText()), "its digest is another one");
    Map<String, String> texts = new HashMap<>();
    for (JsonNode document : bundle.path("documents")) {
      String digest = document.path("doc_sha256").asText(), text = document.path("text").asText();
      require(ApprovalService.hash(text).equals(digest), "the text of a document is another one");
      texts.put(digest, text);
    }
    var published = new HashSet<String>();
    bundle.path("publications").forEach(one -> published.add(one.path("pub_id").asText() + " " + one.path("doc_sha256").asText()));
    var citations = new ArrayList<Citation>();
    for (JsonNode one : bundle.path("answer").path("citations")) {
      String document = one.path("doc_sha256").asText(), text = texts.get(document);
      require(text != null && published.contains(one.path("pub_id").asText() + " " + document), "a cited document is missing");
      int start = one.path("start_char").asInt(-1), end = one.path("end_char").asInt(-1), length = text.codePointCount(0, text.length());
      require(0 <= start && start < end && end <= length, "a quote lies outside its document");
      String quote = part(text, start, end);
      require(quote.equals(one.path("quote").asText()) && ApprovalService.hash(quote).equals(one.path("quote_sha256").asText()),
          "a quote is not what the document says there");
      citations.add(new Citation(one.path("pub_id").asText(), one.path("source_key").asText(), one.path("title").asText(null),
          one.path("url").asText(null), one.path("publisher").asText(null), one.path("revision").asInt(), one.path("recorded_at").asText(),
          one.path("stance").asText(null), start, end, part(text, Math.max(0, start - CONTEXT), start), quote,
          part(text, end, Math.min(length, end + CONTEXT))));
    }
    return citations;
  }

  /** The publications an answer cites, in the form in which a claim monitor reports them. */
  static List<String> publications(JsonNode bundle) {
    var ids = new TreeSet<String>();
    bundle.path("answer").path("citations").forEach(one -> ids.add(one.path("pub_id").asText()));
    return List.copyOf(ids);
  }

  /** Any stretch of a published document in a bundle, with what stands around it, or null if it is not in there. */
  static Citation span(JsonNode bundle, String pubId, int start, int end) {
    for (JsonNode one : bundle.path("publications")) {
      if (!one.path("pub_id").asText().equals(pubId)) continue;
      for (JsonNode document : bundle.path("documents")) {
        if (!document.path("doc_sha256").asText().equals(one.path("doc_sha256").asText())) continue;
        String text = document.path("text").asText();
        int length = text.codePointCount(0, text.length());
        if (start < 0 || start >= end || end > length) return null;
        return new Citation(pubId, one.path("source_key").asText(), one.path("title").asText(null), one.path("url").asText(null),
            one.path("publisher").asText(null), one.path("revision").asInt(), one.path("recorded_at").asText(), null, start, end,
            part(text, Math.max(0, start - CONTEXT), start), part(text, start, end), part(text, end, Math.min(length, end + CONTEXT)));
      }
    }
    return null;
  }

  private static String part(String text, int from, int to) {
    int start = text.offsetByCodePoints(0, from);
    return text.substring(start, text.offsetByCodePoints(start, to - from));
  }

  private static void require(boolean right, String otherwise) {
    if (!right) throw new IllegalArgumentException(otherwise);
  }
}
