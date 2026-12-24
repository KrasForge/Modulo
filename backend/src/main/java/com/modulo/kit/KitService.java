package com.modulo.kit;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/**
 * The kits of this server and what creating a workspace from one writes: the properties of its notes.
 * Notes carry the workspace and the folder they belong to, so a workspace needs no table of its own.
 */
@Service
public class KitService {
  /** The properties that put a note into a folder of a workspace. */
  static final List<Kit.Field> PLACE = List.of(
      new Kit.Field("workspace", "Workspace", "text", null), new Kit.Field("folder", "Folder", "text", null));

  /** A workspace that now exists. {@code id} is what its notes carry. */
  public record Workspace(String id, String name, Kit kit) {}

  private final Map<String, Kit> kits;
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final TransactionTemplate tx;

  /** A wrong kit stops the start, so that nobody finds out while creating a workspace. */
  @Autowired
  public KitService(JdbcTemplate jdbc, ObjectMapper json, PlatformTransactionManager transactions,
      @Value("${modulo.kits.directory:}") String directory) throws IOException {
    this.jdbc = jdbc;
    this.json = json;
    this.tx = new TransactionTemplate(transactions);
    var found = new TreeMap<String, Kit>();
    for (var file : new PathMatchingResourcePatternResolver().getResources("classpath*:kits/*.toml")) {
      add(found, file.getFilename(), file.getContentAsString(StandardCharsets.UTF_8));
    }
    if (!directory.isBlank()) {
      try (var files = Files.newDirectoryStream(Path.of(directory), "*.toml")) {
        for (Path file : files) add(found, file.getFileName().toString(), Files.readString(file));
      }
    }
    this.kits = Map.copyOf(found);
  }

  private static void add(Map<String, Kit> kits, String file, String toml) {
    try {
      Kit kit = Kit.parse(toml);
      if (!file.equals(kit.name() + ".toml")) throw new Kit.Invalid("name: the file has to be " + kit.name() + ".toml");
      if (kits.putIfAbsent(kit.name(), kit) != null) throw new Kit.Invalid("name: there are two kits " + kit.name());
    } catch (Kit.Invalid wrong) {
      throw new IllegalStateException("kit " + file + ": " + wrong.getMessage(), wrong);
    }
  }

  public Collection<Kit> list() {
    return kits.values().stream().sorted(java.util.Comparator.comparing(Kit::title)).toList();
  }

  /** Creates what the workspace needs. Doing it again changes nothing that is there. */
  public Workspace create(long owner, String kitName, String name) {
    Kit kit = kits.get(kitName);
    if (kit == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "KitNotFound");
    if (name == null || name.isBlank() || name.strip().length() > 100 || name.chars().anyMatch(Character::isISOControl)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidWorkspaceName");
    }
    var wanted = new LinkedHashMap<String, Kit.Field>();
    PLACE.forEach(field -> wanted.put(field.key(), field));
    kit.noteSchemas().forEach(schema -> schema.fields().forEach(field -> wanted.put(field.key(), field)));
    tx.executeWithoutResult(status -> define(owner, wanted.values()));
    return new Workspace(UUID.randomUUID().toString(), name.strip(), kit);
  }

  private void define(long owner, Collection<Kit.Field> fields) {
    var rows = new ArrayList<Object[]>();
    for (Kit.Field field : fields) {
      rows.add(new Object[] {owner, field.key(), field.title(), field.type(), json.valueToTree(options(field)).toString()});
    }
    jdbc.batchUpdate("insert into note_property_definitions(owner_id, property_key, title, value_type, options) "
        + "values (?, ?, ?, ?, ?::jsonb) on conflict (owner_id, property_key) do nothing", rows);
    // Type and choices of a property never change, so a different one of the same name cannot be used.
    var present = new java.util.HashMap<String, Map<String, Object>>();
    jdbc.queryForList("select property_key, value_type, options::text as options from note_property_definitions where owner_id = ?", owner)
        .forEach(row -> present.put((String) row.get("property_key"), row));
    for (Kit.Field field : fields) {
      var row = present.get(field.key());
      if (!field.type().equals(row.get("value_type")) || !holds((String) row.get("options"), options(field))) {
        throw new ResponseStatusException(HttpStatus.CONFLICT, "PropertyDefinedDifferently:" + field.key());
      }
    }
  }

  private boolean holds(String present, List<String> wanted) {
    try {
      return List.of(json.readValue(present, String[].class)).containsAll(wanted);
    } catch (IOException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  private static List<String> options(Kit.Field field) {
    return field.options() == null ? List.of() : field.options();
  }
}
