package com.modulo.garden;

import com.modulo.attachment.AttachmentStore;
import com.modulo.audit.AuditEventService;
import com.modulo.garden.GardenCompiler.Garden;
import com.modulo.garden.GardenCompiler.Source;
import com.modulo.security.AuthenticatedUserService;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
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

  public GardenController(JdbcTemplate jdbc, AttachmentStore store, AuthenticatedUserService users, AuditEventService audit) {
    this.jdbc = jdbc;
    this.store = store;
    this.users = users;
    this.audit = audit;
  }

  /** What is published, what is withheld and why. Names private notes, so it is not part of the site. */
  @GetMapping
  public Map<String, Object> preview() {
    var garden = compile();
    return Map.of("digest", garden.digest(), "pages", garden.pages(), "withheld", garden.withheld(),
        "warnings", garden.warnings(), "files", garden.files().keySet());
  }

  @GetMapping("/site.zip")
  public ResponseEntity<byte[]> site() {
    var garden = compile();
    audit.record("GARDEN_EXPORTED", null, users.actor(), null, "ALLOW", null,
        "digest=" + garden.digest() + " pages=" + garden.pages().size());
    return ResponseEntity.ok()
        .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"garden.zip\"")
        .eTag(garden.digest())
        .contentType(MediaType.parseMediaType("application/zip"))
        .body(zip(garden));
  }

  private Garden compile() {
    List<Source> notes = jdbc.query("""
        select n.note_id, n.title, coalesce(n.markdown_content, n.content) as body, p.value #>> '{}' as visibility
        from application.notes n
        left join note_property_values p
          on p.owner_id = n.user_id and p.note_id = n.note_id and p.property_key = 'visibility'
        where n.user_id = ?""",
        (row, i) -> new Source(row.getLong("note_id"), row.getString("title"), row.getString("body"), row.getString("visibility")),
        users.requireUserId());
    return new GardenCompiler(this::attachment).compile(notes);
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
