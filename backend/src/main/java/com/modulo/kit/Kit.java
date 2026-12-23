package com.modulo.kit;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectReader;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.fasterxml.jackson.dataformat.toml.TomlMapper;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * What a new workspace starts with ({@code kit_api = "v1"}). A kit only names things and carries plain
 * text: whatever it could run would be an unknown field, and those are refused.
 */
public record Kit(
    @JsonProperty(value = "kit_api", required = true) String api,
    @JsonProperty(required = true) String name,
    @JsonProperty(required = true) String version,
    @JsonProperty(required = true) String title,
    @JsonProperty(required = true) String description,
    @JsonProperty(value = "workspace_kind", required = true) String workspaceKind,
    /** The view that opens first. */
    @JsonProperty(value = "default_view", required = true) String defaultView,
    @JsonProperty(required = true) List<String> plugins,
    /** Areas of knowledge in Noesis. */
    @JsonProperty(required = true) List<String> areas,
    /** Playbooks of Techne. */
    @JsonProperty(required = true) List<String> missions,
    @JsonProperty(value = "inbox_queue", required = true) String inboxQueue,
    @JsonProperty(required = true) List<String> folders,
    @JsonProperty(value = "note_schemas", required = true) List<NoteSchema> noteSchemas) {

  public record NoteSchema(@JsonProperty(required = true) String name, @JsonProperty(required = true) String title,
      @JsonProperty(required = true) List<Field> fields) {}

  /** A typed property of a note, as in {@code note_property_definitions}. */
  public record Field(@JsonProperty(required = true) String key, @JsonProperty(required = true) String title,
      @JsonProperty(required = true) String type, List<String> options) {}

  /** Why a file is no kit. The message says what to change. */
  public static class Invalid extends IllegalArgumentException {
    Invalid(String message) {
      super(message);
    }
  }

  private static final int MOST_BYTES = 64 * 1024;
  private static final Pattern NAME = Pattern.compile("[a-z][a-z0-9_]{0,62}");
  private static final Pattern ID = Pattern.compile("[a-z][a-z0-9-]{0,62}");
  private static final Pattern VERSION = Pattern.compile("[0-9]{1,6}(\\.[0-9]{1,6}){0,2}");
  /** Shown as it is. Without these characters it is neither markup nor a template anywhere. */
  private static final Pattern NOT_TEXT = Pattern.compile("[\\p{Cntrl}<>`{}$\\\\]|(?i:javascript:)");
  private static final Set<String> TYPES =
      Set.of("text", "number", "boolean", "date", "datetime", "select", "multiSelect", "link", "noteReference");
  private static final ObjectReader TOML = TomlMapper.builder()
      .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
      .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
      .withCoercionConfig(LogicalType.Textual, config -> config.setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
          .setCoercion(CoercionInputShape.Float, CoercionAction.Fail).setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
      .build().readerFor(Kit.class);

  /** Reads and checks one file. */
  public static Kit parse(String toml) {
    if (toml.length() > MOST_BYTES) throw new Invalid("a kit has at most 64 KiB");
    Kit kit;
    try {
      kit = TOML.readValue(toml);
    } catch (JsonProcessingException wrong) {
      throw new Invalid(wrong.getOriginalMessage());
    }
    if (kit == null) throw new Invalid("the file is empty");
    kit.check();
    return kit;
  }

  private void check() {
    if (!"v1".equals(api)) throw new Invalid("kit_api: this server reads \"v1\"");
    match("name", name, NAME);
    match("version", version, VERSION);
    text("title", title, 100);
    text("description", description, 500);
    oneOf("workspace_kind", workspaceKind, Set.of("engineering", "creative"));
    match("default_view", defaultView, ID);
    ids("plugins", plugins, 40);
    ids("areas", areas, 20);
    ids("missions", missions, 20);
    oneOf("inbox_queue", inboxQueue, Set.of("triage", "gates"));
    distinct("folders", folders, 30);
    folders.forEach(folder -> text("folders", folder, 60));
    if (noteSchemas.size() > 20) throw new Invalid("note_schemas: at most 20");
    distinct("note_schemas", noteSchemas.stream().map(NoteSchema::name).toList(), 20);
    var fields = new java.util.HashMap<String, Field>();
    for (NoteSchema schema : noteSchemas) {
      match("note_schemas.name", schema.name(), ID);
      text("note_schemas.title", schema.title(), 100);
      distinct("note_schemas.fields", schema.fields().stream().map(Field::key).toList(), 30);
      for (Field field : schema.fields()) {
        match("fields.key", field.key(), ID);
        text("fields.title", field.title(), 100);
        oneOf("fields.type", field.type(), TYPES);
        boolean choice = Set.of("select", "multiSelect").contains(field.type());
        if (choice != (field.options() != null && !field.options().isEmpty())) {
          throw new Invalid("fields.options: only select and multiSelect have options, and they need some");
        }
        if (choice) {
          distinct("fields.options", field.options(), 50);
          field.options().forEach(option -> text("fields.options", option, 100));
        }
        Field other = fields.putIfAbsent(field.key(), field);
        if (other != null && !other.equals(field)) throw new Invalid("fields.key: " + field.key() + " is defined twice, differently");
      }
    }
  }

  private static void match(String field, String value, Pattern pattern) {
    if (value == null || !pattern.matcher(value).matches()) throw new Invalid(field + ": must match " + pattern);
  }

  private static void oneOf(String field, String value, Set<String> allowed) {
    if (value == null || !allowed.contains(value)) throw new Invalid(field + ": one of " + new java.util.TreeSet<>(allowed));
  }

  private static void text(String field, String value, int most) {
    if (value == null || value.isBlank() || value.length() > most || NOT_TEXT.matcher(value).find()) {
      throw new Invalid(field + ": plain text of at most " + most + " characters");
    }
  }

  private static void ids(String field, List<String> values, int most) {
    distinct(field, values, most);
    values.forEach(value -> match(field, value, ID));
  }

  private static void distinct(String field, List<String> values, int most) {
    if (values == null || values.size() > most || values.contains(null) || new HashSet<>(values).size() != values.size()) {
      throw new Invalid(field + ": at most " + most + " different entries");
    }
  }
}
