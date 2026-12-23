package com.modulo.garden;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.garden.GardenCompiler.Garden;
import com.modulo.garden.GardenCompiler.Source;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.ZipInputStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Sabotage: tries to get private notes, credentials and photo metadata into the public site (MODULO-INV-03). */
class GardenLeakTest {
  private static final String PRIVATE_TITLE = "Zürich Merger Plan", PRIVATE_SLUG = "zurich-merger-plan";
  private static final String SEED = "seeded-9f27c1-do-not-publish";
  private static final Source PRIVATE = new Source(2, PRIVATE_TITLE, "The word is " + SEED + ". Back to [[Soil]].", null);

  @Test void aLinkToAPrivateNoteLeavesNoTrace() {
    var garden = compile(publicNote(1, "Soil", """
        See [[Zürich Merger Plan]], [[Zürich Merger Plan#Terms|the terms]], ![[Zürich Merger Plan]],
        `[[Zürich Merger Plan]]` and [this](#wiki:2), [that](/notes/2), [third](garden:2).

        [[Compost]] is fine."""), publicNote(3, "Compost", "Back to [[Soil|the soil]]."), PRIVATE);

    assertEquals(List.of("soil.html", "compost.html"), garden.pages().stream().map(GardenCompiler.Page::path).toList());
    assertClean(garden);
    String soil = text(garden, "soil.html");
    assertTrue(soil.contains("<a href=\"compost.html\">Compost</a>"), soil);
    assertTrue(soil.contains("the terms"), soil);
    assertFalse(soil.contains("garden:") || soil.contains("#wiki") || soil.contains("/notes/"), soil);
    assertTrue(soil.contains("Linked from"), soil);
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "We discussed the zurich merger plan.",
      "[Zürich Merger Plan](/notes/2)",
      "[docs](https://example.test/zurich-merger-plan)",
      "[docs](https://example.test/Z%C3%BCrich%20Merger%20Plan)",
      "[docs](https://example.test/ \"Zürich Merger Plan\")",
      "[[Zürich Merger Plan|about the Zürich Merger Plan]]",
      "Zür**ich** Merger\nPlan",
      "Z&uuml;rich Merger Plan",
      "Zürich\u200b Merger Plan",
      "```\nZürich Merger Plan\n```"})
  void aPageThatStillNamesAPrivateNoteIsWithheld(String markdown) {
    var garden = compile(publicNote(1, "Soil", markdown), publicNote(3, "Compost", "See [[Soil]]."), PRIVATE);
    assertEquals(List.of("compost.html"), garden.pages().stream().map(GardenCompiler.Page::path).toList());
    assertEquals(List.of(1L), garden.withheld().stream().map(GardenCompiler.Finding::id).toList());
    assertClean(garden);
    assertFalse(text(garden, "compost.html").contains("Soil"), "a withheld note is private for the others too");
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "<!-- Zürich Merger Plan seeded-9f27c1-do-not-publish -->",
      "Text <span title=\"Zürich Merger Plan\"></span> more",
      "%% Zürich Merger Plan seeded-9f27c1-do-not-publish %%",
      "```java Zürich Merger Plan\nint a;\n```",
      "![x](/api/files/2/plan.png \"Zürich Merger Plan\")",
      "[ref]: https://example.test \"Zürich Merger Plan\""})
  void hiddenTextIsDroppedAndThePageStays(String markdown) {
    var garden = compile(publicNote(1, "Soil", "Before\n\n" + markdown + "\n\nAfter"), PRIVATE);
    assertEquals(1, garden.pages().size(), garden.withheld().toString());
    assertClean(garden);
  }

  /** Assembled here so that no credential-shaped literal is in the repository. */
  @Test void aPageWithACredentialIsWithheld() {
    for (String secret : List.of("AKIA" + "ABCDEFGHIJKLMNOP", "ghp" + "_abcdefghijklmnopqrstuvwxyz0123",
        "-----BEGIN RSA " + "PRIVATE KEY-----", "postgres://user:" + "hunter22@db.example.test/x",
        "password" + ": correct-horse", "sk-" + "abcdefghijklmnopqrstuv",
        "eyJhbGciOiJIUzI1NiJ9" + ".eyJzdWIiOiIxMjM0In0" + ".c2lnbmF0dXJl")) {
      for (String place : List.of("Use " + secret + " here", "```\n" + secret + "\n```", "<!-- " + secret + " -->")) {
        var garden = compile(publicNote(1, "Soil", place));
        assertEquals(List.of(), garden.pages(), place);
        assertFalse(garden.withheld().toString().contains(secret), "the report must not repeat it");
      }
    }
  }

  @Test void contactDataIsBlanked() {
    var garden = compile(publicNote(1, "Soil by ann@example.test",
        "Write <ann@example.test> or [mail](mailto:ann@example.test), +49 170 1234567, DE89 3704 0044 0532 0130 00."));
    String all = everything(garden);
    for (String part : List.of("ann@", "1234567", "0532")) assertFalse(all.contains(part), all);
    assertEquals(1, garden.pages().size());
  }

  @Test void onlyAnUncontradictedDeclarationPublishes() {
    assertTrue(GardenCompiler.isPublic(new Source(1, "a", "x", "public_garden")));
    assertTrue(GardenCompiler.isPublic(new Source(1, "a", "---\nvisibility: public_garden # yes\n---\nx", null)));
    assertTrue(GardenCompiler.isPublic(new Source(1, "a", "---\r\nmoduloProperties:\r\n  visibility: \"public_garden\"\r\n---\r\nx", null)));
    for (var note : List.of(new Source(1, "a", "x", null), new Source(1, "a", null, null), new Source(1, "a", "x", "private"),
        new Source(1, "a", "x", "[\"public_garden\"]"),
        new Source(1, "a", "---\nvisibility: private\n---\nx", "public_garden"),
        new Source(1, "a", "---\nvisibility: public_garden\n---\nx", "private"),
        new Source(1, "a", "visibility: public_garden", null),
        new Source(1, "a", "x\n---\nvisibility: public_garden\n---\n", null))) {
      assertFalse(GardenCompiler.isPublic(note), note.toString());
    }
  }

  @Test void photosLoseTheirMetadataAndKeepTheirOrientation() throws Exception {
    byte[] photo = photoWithExif();
    assertTrue(new String(photo, StandardCharsets.ISO_8859_1).contains(SEED));
    var asked = new ArrayList<String>();
    var garden = new GardenCompiler((note, name) -> {
      asked.add(note + "/" + name);
      return Optional.of(photo);
    }).compile(List.of(publicNote(1, "Soil", "![bed](/api/files/1/a.jpg) ![other](/api/files/2/b.jpg) ![far](https://example.test/c.jpg)"), PRIVATE));

    assertEquals(List.of("1/a.jpg"), asked, "files of other notes are not even read");
    var images = garden.files().entrySet().stream().filter(file -> file.getKey().startsWith("images/")).toList();
    assertEquals(1, images.size());
    byte[] clean = images.get(0).getValue();
    String raw = new String(clean, StandardCharsets.ISO_8859_1);
    assertFalse(raw.contains(SEED) || raw.contains("Exif"));
    var image = ImageIO.read(new java.io.ByteArrayInputStream(clean));
    assertEquals(20, image.getWidth(), "rotated by a quarter turn");
    assertEquals(40, image.getHeight());
    assertClean(garden);
    assertEquals(1, garden.warnings().size());
  }

  @Test void theSameNotesGiveTheSameBytes() throws Exception {
    var notes = new ArrayList<>(List.of(publicNote(1, "Soil", "[[Compost]]"), publicNote(3, "Compost", "x"),
        publicNote(4, "compost", "same slug"), PRIVATE));
    byte[] first = GardenController.zip(compile(notes.toArray(Source[]::new)));
    Collections.reverse(notes);
    assertArrayEquals(first, GardenController.zip(compile(notes.toArray(Source[]::new))));
    var names = new ArrayList<String>();
    try (var zip = new ZipInputStream(new java.io.ByteArrayInputStream(first))) {
      for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) names.add(entry.getName());
    }
    assertEquals(List.of("SHA256SUMS", "compost-2.html", "compost.html", "index.html", "soil.html", "style.css"), names);
  }

  @Test void scriptsDoNotSurvive() {
    String all = everything(compile(publicNote(1, "<script>alert(1)</script>",
        "<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)>")));
    assertFalse(all.contains("<script") || all.contains("javascript:") || all.contains("onerror"), all);
  }

  private static Source publicNote(long id, String title, String markdown) {
    return new Source(id, title, markdown, "public_garden");
  }

  private static Garden compile(Source... notes) {
    return new GardenCompiler((note, name) -> Optional.empty()).compile(List.of(notes));
  }

  private static void assertClean(Garden garden) {
    String all = everything(garden).toLowerCase(Locale.ROOT);
    for (String trace : List.of(PRIVATE_TITLE, PRIVATE_SLUG, "merger", SEED)) {
      assertFalse(all.contains(trace.toLowerCase(Locale.ROOT)), trace + " in\n" + all);
    }
  }

  private static String everything(Garden garden) {
    var all = new StringBuilder();
    garden.files().forEach((name, bytes) -> all.append(name).append('\n').append(new String(bytes, StandardCharsets.UTF_8)).append('\n'));
    return all.toString();
  }

  private static String text(Garden garden, String file) {
    return new String(garden.files().get(file), StandardCharsets.UTF_8);
  }

  /** 40x20 pixels with an EXIF block: orientation 6 and the seed as image description. */
  private static byte[] photoWithExif() throws Exception {
    var plain = new ByteArrayOutputStream();
    ImageIO.write(new BufferedImage(40, 20, BufferedImage.TYPE_INT_RGB), "jpg", plain);
    byte[] seed = SEED.getBytes(StandardCharsets.US_ASCII);
    var exif = java.nio.ByteBuffer.allocate(6 + 8 + 2 + 12 + 4 + seed.length);
    exif.put("Exif\0\0".getBytes(StandardCharsets.US_ASCII)).putShort((short) 0x4d4d).putShort((short) 42).putInt(8)
        .putShort((short) 1).putShort((short) 0x0112).putShort((short) 3).putInt(1).putShort((short) 6).putShort((short) 0)
        .putInt(0).put(seed);
    byte[] jpeg = plain.toByteArray();
    var out = new ByteArrayOutputStream();
    out.write(jpeg, 0, 2);
    out.write(0xff);
    out.write(0xe1);
    out.write((exif.capacity() + 2) >> 8);
    out.write((exif.capacity() + 2) & 0xff);
    out.write(exif.array());
    out.write(jpeg, 2, jpeg.length - 2);
    return out.toByteArray();
  }
}
