package com.modulo.editor;

import org.commonmark.parser.Parser;
import org.commonmark.renderer.html.HtmlRenderer;

/**
 * Markdown of a note as HTML for pages that Modulo serves itself. HTML in the note is shown as text and
 * links with a script are emptied: a note may hold anything that was imported into it.
 */
public final class NoteHtml {
  private static final Parser PARSER = Parser.builder().build();
  private static final HtmlRenderer RENDERER = HtmlRenderer.builder().escapeHtml(true).sanitizeUrls(true).build();

  private NoteHtml() {}

  public static String render(String markdown) {
    return RENDERER.render(PARSER.parse(markdown == null ? "" : markdown));
  }
}
