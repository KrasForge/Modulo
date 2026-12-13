package com.modulo.blueprint;

import com.modulo.note.Note;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Optional {@code trigger.note.saved} filters: {@code tag} fires only for notes carrying that tag,
 * {@code skipTag} never fires for notes carrying it, so a flow that marks its notes does not trigger
 * itself again. Tag names compare case-insensitively without a leading '#'.
 */
public final class NoteTagFilter {
  private NoteTagFilter() {}

  public static boolean matches(Note note, Map<String, Object> config) {
    if (config == null) return true;
    Set<String> tags = new HashSet<>();
    if (note != null && note.getTags() != null) {
      for (var tag : note.getTags()) if (tag != null && tag.getName() != null) tags.add(normalize(tag.getName()));
    }
    if (config.get("tag") instanceof String name && !name.isBlank() && !tags.contains(normalize(name))) return false;
    return !(config.get("skipTag") instanceof String name && !name.isBlank() && tags.contains(normalize(name)));
  }

  private static String normalize(String tag) {
    String trimmed = tag.trim();
    return (trimmed.startsWith("#") ? trimmed.substring(1) : trimmed).toLowerCase(Locale.ROOT);
  }
}
