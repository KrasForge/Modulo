package com.modulo.garden;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import com.modulo.garden.GardenCompiler.Garden;
import com.modulo.garden.GardenCompiler.Source;
import com.modulo.note.ConflictResolutionService;
import com.modulo.note.Note;
import com.modulo.note.NoteRepository;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.tag.Tag;
import com.modulo.tag.TagService;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * ADR-009 (MODULO-214) Sabotage & Parity Gate:
 * <ul>
 *   <li>Notes compiled from {@code engagement_airgap} and {@code owner_private} KBs are unconditionally
 *       excluded from {@code GET /api/garden/site.zip}, even if a visibility field claims {@code public_garden}.</li>
 *   <li>Eligible {@code public_reference} KB wiki notes export cleanly into {@code site.zip} without leaking
 *       titles or contents of private/airgap KB notes.</li>
 *   <li>Re-syncing an unchanged compiled wiki page creates {@code 0} extra note revisions.</li>
 * </ul>
 */
class PublicGardenTest {

  private static final String AIRGAP_SECRET_PHRASE = "airgap-audit-finding-9a4e1c";
  private static final String PRIVATE_CORPUS_PHRASE = "owner-private-tax-ledger-7c2f";

  private static final String PUBLIC_REFERENCE_WIKI = """
      ---
      modulo_schema: noesis.wiki-page.v1
      kb_id: main
      custody_class: public_reference
      allow_public_garden_export: true
      visibility: public_garden
      entity_id: ent_01JFX9V4PoolMgr
      decimal_division: "005"
      ---
      # Uniswap v4 PoolManager

      ## Operator Notes & Theses
      Human thesis notes for public reference documentation.

      <!-- noesis:managed:start section="facts" sha256="e3b0c44298fc1c149afbf4c8996fb924" -->
      ## Verified Relationships & Facts
      * Implements [[EIP-1153 Transient Storage]] (`SUPPORTS` · 3 independent origins)
      <!-- noesis:managed:end -->
      """;

  private static final String PUBLIC_REFERENCE_TARGET = """
      ---
      modulo_schema: noesis.wiki-page.v1
      kb_id: main
      custody_class: public_reference
      visibility: public_garden
      ---
      # EIP-1153 Transient Storage

      Standardized transient storage opcodes TLOAD and TSTORE.
      """;

  @Test
  void blocksEngagementAirgapAndOwnerPrivateKbNotesFromSiteZipWhileExportingPublicReference() throws Exception {
    // Even if DB visibility was erroneously flipped to public_garden, custody headers MUST win.
    Source airgapByFrontmatter = new Source(
        10L,
        "Client Alpha Vault Audit",
        """
        ---
        modulo_schema: noesis.wiki-page.v1
        kb_id: airgap_client_alpha
        custody_class: engagement_airgap
        visibility: public_garden
        ---
        # Client Alpha Vault Audit
        Finding token: """ + AIRGAP_SECRET_PHRASE,
        "public_garden");

    Source ownerPrivateByVisibility = new Source(
        11L,
        "Personal Correspondence Archive",
        """
        ---
        modulo_schema: noesis.wiki-page.v1
        kb_id: personal_mail_2026
        custody_class: owner_private
        visibility: private_vault
        public_garden_blocked: true
        ---
        # Personal Correspondence Archive
        Private marker: """ + PRIVATE_CORPUS_PHRASE,
        "public_garden");

    Source airgapByProperty = new Source(
        12L,
        "NDA Architecture Dossier",
        "Confidential NDA diagram",
        "public_garden",
        "engagement_airgap",
        Boolean.TRUE);

    Source publicRef = new Source(20L, "Uniswap v4 PoolManager", PUBLIC_REFERENCE_WIKI, "public_garden", "public_reference", Boolean.FALSE);
    Source publicTarget = new Source(21L, "EIP-1153 Transient Storage", PUBLIC_REFERENCE_TARGET, "public_garden", "public_reference", Boolean.FALSE);

    Garden garden = new GardenCompiler((note, name) -> Optional.empty())
        .compile(List.of(airgapByFrontmatter, ownerPrivateByVisibility, airgapByProperty, publicRef, publicTarget));

    assertEquals(
        List.of("uniswap-v4-poolmanager.html", "eip-1153-transient-storage.html"),
        garden.pages().stream().map(GardenCompiler.Page::path).toList());

    byte[] archive = GardenController.zip(garden);
    Map<String, String> entries = unzipUtf8(archive);

    assertTrue(entries.containsKey("index.html"));
    assertTrue(entries.containsKey("SHA256SUMS"));
    assertTrue(entries.containsKey("uniswap-v4-poolmanager.html"));
    assertTrue(entries.containsKey("eip-1153-transient-storage.html"));
    assertFalse(entries.containsKey("client-alpha-vault-audit.html"));
    assertFalse(entries.containsKey("personal-correspondence-archive.html"));
    assertFalse(entries.containsKey("nda-architecture-dossier.html"));

    String allZipText = String.join("\n", entries.values()).toLowerCase(Locale.ROOT);
    for (String forbidden : List.of(
        AIRGAP_SECRET_PHRASE,
        PRIVATE_CORPUS_PHRASE,
        "client alpha vault audit",
        "personal correspondence archive",
        "nda architecture dossier",
        "airgap_client_alpha",
        "personal_mail_2026")) {
      assertFalse(allZipText.contains(forbidden), "leaked forbidden private KB trace into site.zip: " + forbidden);
    }
    assertTrue(entries.get("uniswap-v4-poolmanager.html").contains("eip-1153-transient-storage.html"));
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "---\nmodulo_schema: noesis.wiki-page.v1\ncustody_class: engagement_airgap\nvisibility: public_garden\n---\nbody",
      "---\nmodulo_schema: noesis.wiki-page.v1\ncustody_class: owner_private\nvisibility: public_garden\n---\nbody",
      "---\nmodulo_schema: noesis.wiki-page.v1\npublic_garden_blocked: true\nvisibility: public_garden\n---\nbody",
      "---\nmodulo_schema: noesis.wiki-page.v1\nallow_public_garden_export: false\nvisibility: public_garden\n---\nbody",
      "---\nmodulo_schema: noesis.wiki-page.v1\nallow_garden_export: false\nvisibility: public_garden\n---\nbody",
      "---\nmodulo_schema: noesis.wiki-page.v1\nvisibility: private_vault\n---\nbody"
  })
  void custodyGateRejectsEveryPrivateOrAirgapFrontmatterVariant(String markdown) {
    Source note = new Source(99L, "Guarded Note", markdown, "public_garden");
    assertTrue(GardenCompiler.isCustodyBlocked(note));
    assertFalse(GardenCompiler.isPublic(note));
  }

  @Test
  void publicReferenceNoteReferencingAirgapNoteTitleIsWithheldFromSiteZip() throws Exception {
    Source airgap = new Source(
        100L,
        "Client Orion Airgap Findings",
        "---\nmodulo_schema: noesis.wiki-page.v1\ncustody_class: engagement_airgap\nvisibility: private_vault\n---\nSecret",
        "private_vault");
    Source leakyPublic = new Source(
        101L,
        "Public Summary",
        "Cross-checked against Client Orion Airgap Findings in Q4.",
        "public_garden",
        "public_reference",
        Boolean.FALSE);
    Source cleanPublic = new Source(
        102L,
        "Clean Reference",
        "Standalone public specification.",
        "public_garden",
        "public_reference",
        Boolean.FALSE);

    Garden garden = new GardenCompiler((note, name) -> Optional.empty())
        .compile(List.of(airgap, leakyPublic, cleanPublic));

    assertEquals(List.of("clean-reference.html"), garden.pages().stream().map(GardenCompiler.Page::path).toList());
    assertEquals(List.of(101L), garden.withheld().stream().map(GardenCompiler.Finding::id).toList());
    String allZip = String.join("\n", unzipUtf8(GardenController.zip(garden)).values()).toLowerCase(Locale.ROOT);
    assertFalse(allZip.contains("client orion"));
    assertFalse(allZip.contains("public summary"));
  }

  @Test
  void unchangedWikiPageSyncCreatesZeroExtraNoteRevisions() {
    NoteRepository noteRepository = mock(NoteRepository.class);
    TagService tagService = mock(TagService.class);
    AuthenticatedUserService users = mock(AuthenticatedUserService.class);
    when(users.actor()).thenReturn("noesis-wiki-compiler");
    when(tagService.createOrGetTag(anyString())).thenAnswer(inv -> new Tag(inv.getArgument(0)));

    ConflictResolutionService service = new ConflictResolutionService(noteRepository, tagService);
    ReflectionTestUtils.setField(service, "users", users);

    Note existing = new Note("Uniswap v4 PoolManager", PUBLIC_REFERENCE_WIKI);
    existing.setId(42L);
    existing.setMarkdownContent(PUBLIC_REFERENCE_WIKI);
    existing.setVersion(7L);
    existing.addTag(new Tag("kb:main"));
    when(noteRepository.findById(42L)).thenReturn(Optional.of(existing));
    when(noteRepository.save(any(Note.class))).thenAnswer(inv -> {
      Note saved = inv.getArgument(0);
      saved.setVersion(saved.getVersion() + 1);
      return saved;
    });

    // Re-syncing the exact same compiled wiki page must be a strict no-op: 0 writes, 0 extra revisions.
    Note afterNoOpSync = service.updateNoteWithConflictCheck(
        42L,
        7L,
        "Uniswap v4 PoolManager",
        PUBLIC_REFERENCE_WIKI,
        PUBLIC_REFERENCE_WIKI,
        List.of("kb:main"),
        "noesis-wiki-compiler");

    assertEquals(7L, afterNoOpSync.getVersion());
    verify(noteRepository, never()).save(any());

    // Updating the managed block actually increments the revision once.
    String updatedMarkdown = PUBLIC_REFERENCE_WIKI.replace("3 independent origins", "4 independent origins");
    Note afterRealSync = service.updateNoteWithConflictCheck(
        42L,
        7L,
        "Uniswap v4 PoolManager",
        updatedMarkdown,
        updatedMarkdown,
        List.of("kb:main"),
        "noesis-wiki-compiler");

    assertEquals(8L, afterRealSync.getVersion());
    verify(noteRepository, times(1)).save(existing);
  }

  private static Map<String, String> unzipUtf8(byte[] zipBytes) throws Exception {
    Map<String, String> files = new LinkedHashMap<>();
    try (var zip = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
      for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
        files.put(entry.getName(), new String(zip.readAllBytes(), StandardCharsets.UTF_8));
      }
    }
    return files;
  }
}
