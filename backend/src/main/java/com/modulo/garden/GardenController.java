package com.modulo.garden;

import com.modulo.attachment.AttachmentStore;
import com.modulo.audit.AuditEventService;
import com.modulo.garden.GardenCompiler.Garden;
import com.modulo.garden.GardenCompiler.Kind;
import com.modulo.garden.GardenCompiler.Named;
import com.modulo.garden.GardenCompiler.Source;
import com.modulo.garden.GardenCompiler.Surroundings;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import com.modulo.security.AuthenticatedUserService;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The caller's own garden: first what it would contain, then the site. Modulo does not host it. */
@RestController
@RequestMapping("/api/garden")
public class GardenController {
  private static final long MAX_IMAGE_BYTES = 50L * 1024 * 1024;

  private final JdbcTemplate jdbc;
  private final AttachmentStore store;
  private final AuthenticatedUserService users;
  private final AuditEventService audit;
  private final PluginTaxonomyValidator taxonomyValidator;

  @org.springframework.beans.factory.annotation.Autowired
  public GardenController(
      JdbcTemplate jdbc,
      AttachmentStore store,
      AuthenticatedUserService users,
      AuditEventService audit,
      PluginTaxonomyValidator taxonomyValidator) {
    this.jdbc = jdbc;
    this.store = store;
    this.users = users;
    this.audit = audit;
    this.taxonomyValidator = taxonomyValidator;
  }

  public GardenController(JdbcTemplate jdbc, AttachmentStore store, AuthenticatedUserService users, AuditEventService audit) {
    this(jdbc, store, users, audit, null);
  }

  /** What is published, what is withheld and why. Names private notes, so it is not part of the site. */
  @GetMapping
  public Map<String, Object> preview(HttpServletRequest request) {
    var garden = compile(request);
    return Map.of("digest", garden.digest(), "pages", garden.pages(), "withheld", garden.withheld(),
        "warnings", garden.warnings(), "files", garden.files().keySet());
  }

  @GetMapping("/site.zip")
  public ResponseEntity<byte[]> site(HttpServletRequest request) {
    var garden = compile(request);
    audit.record("GARDEN_EXPORTED", null, users.actor(), null, "ALLOW", null,
        "digest=" + garden.digest() + " pages=" + garden.pages().size());
    return ResponseEntity.ok()
        .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"garden.zip\"")
        .eTag(garden.digest())
        .contentType(MediaType.parseMediaType("application/zip"))
        .body(zip(garden));
  }

  private Garden compile(HttpServletRequest request) {
    String host = request.getServerName().toLowerCase(Locale.ROOT);
    List<Source> notes = jdbc.query("""
        select n.note_id, n.title, coalesce(n.markdown_content, n.content) as body,
               pv.value #>> '{}' as visibility,
               pc.value #>> '{}' as custody_class,
               pb.value #>> '{}' as public_garden_blocked,
               pa.value #>> '{}' as allow_public_garden_export,
               pp.value #>> '{}' as plugin_id,
               pe.value #>> '{}' as plugin_max_exposure,
               pt.value #>> '{}' as tlp_level
        from application.notes n
        left join note_property_values pv
          on pv.owner_id = n.user_id and pv.note_id = n.note_id and pv.property_key = 'visibility'
        left join note_property_values pc
          on pc.owner_id = n.user_id and pc.note_id = n.note_id and pc.property_key = 'custody_class'
        left join note_property_values pb
          on pb.owner_id = n.user_id and pb.note_id = n.note_id and pb.property_key = 'public_garden_blocked'
        left join note_property_values pa
          on pa.owner_id = n.user_id and pa.note_id = n.note_id and pa.property_key = 'allow_public_garden_export'
        left join note_property_values pp
          on pp.owner_id = n.user_id and pp.note_id = n.note_id and pp.property_key = 'plugin_id'
        left join note_property_values pe
          on pe.owner_id = n.user_id and pe.note_id = n.note_id and pe.property_key = 'plugin_max_exposure'
        left join note_property_values pt
          on pt.owner_id = n.user_id and pt.note_id = n.note_id and pt.property_key = 'tlp_level'
        where n.user_id = ?""",
        (row, i) -> {
          String blockedProp = row.getString("public_garden_blocked");
          String allowProp = row.getString("allow_public_garden_export");
          Boolean blocked = "true".equalsIgnoreCase(blockedProp) || "false".equalsIgnoreCase(allowProp) ? Boolean.TRUE : null;
          return new Source(
              row.getLong("note_id"),
              row.getString("title"),
              row.getString("body"),
              row.getString("visibility"),
              row.getString("custody_class"),
              blocked,
              row.getString("plugin_id"),
              row.getString("plugin_max_exposure"),
              row.getString("tlp_level"));
        },
        users.requireUserId());
    GardenCompiler compiler =
        taxonomyValidator != null
            ? new GardenCompiler(this::attachment, taxonomyValidator)
            : new GardenCompiler(this::attachment);
    return compiler.compile(notes, new Surroundings(names(), Set.of(host)));
  }

  /** Titles of records and names of files. What only the browser can decrypt is not here; see the journal links. */
  private List<Named> names() {
    long owner = users.requireUserId();
    var names = new ArrayList<Named>(jdbc.query("""
        select distinct s.namespace, s.state_key, t.name #>> '{}' as name
        from plugin_state s, lateral jsonb_path_query(s.value, 'lax $.**.title') as t(name)
        where s.owner_id = ? and not s.deleted and jsonb_typeof(t.name) = 'string'""", (row, i) -> {
          String namespace = row.getString("namespace");
          String stateKey = row.getString("state_key");
          boolean restrictedPlugin =
              taxonomyValidator != null
                  && taxonomyValidator.find(namespace).isPresent()
                  && !PluginCustodyPolicy.isPublicGardenEligible(namespace, null, null, taxonomyValidator);
          Kind kind =
              namespace.equals("workspace-media-library")
                  ? Kind.MEDIA
                  : restrictedPlugin || stateKey.startsWith("journal") || namespace.contains("journal")
                      ? Kind.JOURNAL
                      : Kind.RECORD;
          return new Named(kind, row.getString("name"));
        }, owner));
    names.addAll(jdbc.query("select distinct a.original_filename from application.attachments a join application.notes n on n.note_id = a.note_id "
        + "where n.user_id = ?", (row, i) -> new Named(Kind.FILE, row.getString(1)), owner));
    return names;
  }

  /** The compiler asks only for files of a note it is publishing, which belongs to the caller. */
  private Optional<byte[]> attachment(long note, String name) {
    if (jdbc.queryForObject("select count(*) from application.attachments where note_id = ? and blob_name = ? and is_active = false",
        Integer.class, note, name) > 0) return Optional.empty();
    try {
      var file = store.find(note, name);
      if (file.isEmpty() || Files.size(file.get()) > MAX_IMAGE_BYTES) return Optional.empty();
      return Optional.of(Files.readAllBytes(file.get()));
    } catch (IOException unreadable) {
      throw new UncheckedIOException(unreadable);
    }
  }

  /** No timestamps, sorted names: the same garden is the same archive. */
  static byte[] zip(Garden garden) {
    var bytes = new ByteArrayOutputStream();
    try (var zip = new ZipOutputStream(bytes)) {
      for (var file : garden.files().entrySet()) {
        var entry = new ZipEntry(file.getKey());
        entry.setTimeLocal(LocalDateTime.of(1980, 1, 1, 0, 0));
        zip.putNextEntry(entry);
        zip.write(file.getValue());
        zip.closeEntry();
      }
    } catch (IOException impossible) {
      throw new UncheckedIOException(impossible);
    }
    return bytes.toByteArray();
  }
}
