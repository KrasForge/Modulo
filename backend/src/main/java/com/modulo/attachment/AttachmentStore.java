package com.modulo.attachment;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Attachment binaries on the local filesystem: {@code <modulo.upload.dir>/<note id>/<random name>}.
 * Callers check that the current user owns the note; this class only keeps paths inside the store.
 */
@Component
public class AttachmentStore {
  /** {@code container_name} of every row whose bytes live here. */
  public static final String CONTAINER = "local";

  private final Path root;

  public AttachmentStore(@Value("${modulo.upload.dir:${java.io.tmpdir}/modulo-uploads}") String directory) {
    this.root = Path.of(directory).toAbsolutePath().normalize();
  }

  /** Writes the bytes under a fresh random name and returns that name. */
  public String save(long noteId, String originalFilename, InputStream bytes) throws IOException {
    Path directory = Files.createDirectories(directory(noteId));
    String name = UUID.randomUUID() + extension(originalFilename);
    Path target = directory.resolve(name);
    try {
      Files.copy(bytes, target);
    } catch (IOException failure) {
      Files.deleteIfExists(target);
      throw failure;
    }
    return name;
  }

  /** The stored file, or empty when it is missing or the name would leave the note's directory. */
  public Optional<Path> find(long noteId, String name) throws IOException {
    Path directory = directory(noteId);
    Path file = directory.resolve(name).normalize();
    if (!directory.equals(file.getParent()) || !file.getFileName().toString().equals(name)) return Optional.empty();
    if (!Files.isRegularFile(file) || !file.toRealPath().startsWith(directory.toRealPath())) return Optional.empty();
    return Optional.of(file);
  }

  public void delete(long noteId, String name) throws IOException {
    var file = find(noteId, name);
    if (file.isPresent()) Files.deleteIfExists(file.get());
  }

  public static String url(long noteId, String name) {
    return "/api/files/" + noteId + "/" + name;
  }

  private Path directory(long noteId) {
    return root.resolve(Long.toString(noteId));
  }

  private static String extension(String filename) {
    if (filename == null || !filename.contains(".")) return "";
    String extension = filename.substring(filename.lastIndexOf('.'));
    return extension.matches("\\.[A-Za-z0-9]{1,10}") ? extension : "";
  }
}
