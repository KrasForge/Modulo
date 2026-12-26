package com.modulo.garden;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import com.modulo.plugin.manifest.PluginTaxonomyManifest;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.*;
import java.util.function.BiFunction;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.commonmark.ext.autolink.AutolinkExtension;
import org.commonmark.ext.gfm.tables.TablesExtension;
import org.commonmark.node.*;
import org.commonmark.parser.Parser;
import org.commonmark.renderer.html.HtmlRenderer;
import org.jsoup.Jsoup;

/**
 * Turns the notes marked {@code visibility: public_garden} into static pages (MODULO-INV-03).
 * Everything else about the owner's notes is an input only so that it can be kept out: a page that
 * still names a private note, or holds a credential, is withheld and becomes private itself.
 * The same notes always give the same bytes.
 */
public final class GardenCompiler {
  public static final String PUBLIC = "public_garden";
  static final String PRIVATE_LINK = "(private note)";

  /**
   * @param visibility the note's typed {@code visibility} property, or null
   * @param pluginId optional owning ADR-0013 plugin id (e.g. {@code life.finance_ledger_view})
   * @param pluginMaxExposure optional explicit {@code max_exposure} ({@code public_eligible},
   *     {@code personal_private}, {@code tlp_restricted})
   * @param tlpLevel optional TLP marking ({@code clear}, {@code green}, {@code amber},
   *     {@code amber+strict}, {@code red})
   */
  public record Source(
      long id,
      String title,
      String markdown,
      String visibility,
      String custodyClass,
      Boolean publicGardenBlocked,
      String pluginId,
      String pluginMaxExposure,
      String tlpLevel) {
    public Source(long id, String title, String markdown, String visibility) {
      this(id, title, markdown, visibility, null, null, null, null, null);
    }

    public Source(
        long id,
        String title,
        String markdown,
        String visibility,
        String custodyClass,
        Boolean publicGardenBlocked) {
      this(id, title, markdown, visibility, custodyClass, publicGardenBlocked, null, null, null);
    }
  }

  /**
   * Representation of a {@code plugin_state} document evaluated for ADR-0013 custody protection
   * during Public Garden compilation. Records owned by {@code personal_private} or
   * {@code tlp_restricted} plugins are never exported and their distinctive names withhold leaky
   * public notes.
   */
  public record PluginStateRecord(
      String namespace,
      String pluginId,
      String stateKey,
      String title,
      String payloadPreview,
      String maxExposure,
      String tlpLevel) {}

  /** What else of the workspace has a name that is not for readers. */
  public enum Kind {
    /** An entry of the journal: a page that names it is not published. */
    JOURNAL,
    /** The original name of an attachment: like the journal. */
    FILE,
    /** Any other record. It may be called like an ordinary thing, so a page that names it only gets a warning. */
    RECORD,
    /** A film or an album has a public name. Only the entry about it is private. */
    MEDIA
  }

  public record Named(Kind kind, String name) {}

  /**
   * @param hosts addresses of this Modulo; links to them, and to hosts of a home network, go nowhere for a reader
   */
  public record Surroundings(Collection<Named> names, Set<String> hosts) {
    public static final Surroundings NONE = new Surroundings(List.of(), Set.of());
  }

  public record Page(long id, String title, String path) {}

  /** For the owner only: it names notes that are not published. */
  public record Finding(long id, String title, List<String> reasons) {}

  public record Garden(SortedMap<String, byte[]> files, List<Page> pages, List<Finding> withheld,
      List<Finding> warnings, String digest) {}

  private static final Pattern FRONTMATTER = Pattern.compile("\\A\\uFEFF?---[ \\t]*\\r?\\n(.*?)^---[ \\t]*(?:\\r?\\n|\\z)", Pattern.DOTALL | Pattern.MULTILINE);
  private static final Pattern VISIBILITY = Pattern.compile("(?m)^[ \\t]*[\"']?visibility[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Pattern CUSTODY_CLASS = Pattern.compile("(?m)^[ \\t]*[\"']?custody_class[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Pattern PUBLIC_GARDEN_BLOCKED = Pattern.compile("(?m)^[ \\t]*[\"']?public_garden_blocked[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Pattern ALLOW_GARDEN_EXPORT = Pattern.compile("(?m)^[ \\t]*[\"']?allow_(?:public_)?garden_export[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Pattern PLUGIN_ID_HEADER = Pattern.compile("(?m)^[ \\t]*[\"']?(?:plugin_id|owner_plugin|source_plugin)[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Pattern PLUGIN_MAX_EXPOSURE_HEADER = Pattern.compile("(?m)^[ \\t]*[\"']?(?:plugin_max_exposure|max_exposure)[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Pattern TLP_HEADER = Pattern.compile("(?m)^[ \\t]*[\"']?(?:tlp|tlp_level)[\"']?[ \\t]*:[ \\t]*[\"']?([^\"'#\\r\\n]*?)[\"']?[ \\t]*(?:#.*)?\\r?$");
  private static final Set<String> BLOCKED_CUSTODY_CLASSES = Set.of(
      "engagement_airgap",
      "owner_private",
      "personal_private",
      "tlp_restricted",
      "personal_vault",
      "pdk_nda_airgap");
  private static final Set<String> PUBLIC_SIM_CUSTODY_CLASSES = Set.of(
      "public_eligible",
      "public_reference",
      "public_publish");
  private static final Pattern FENCED_BLOCK = Pattern.compile("(?ms)^[ \\t]*`{3,}[ \\t]*([A-Za-z0-9_.-]*)[ \\t]*\\r?\\n(.*?)^[ \\t]*`{3,}[ \\t]*$");
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final Pattern WIKI = Pattern.compile("!?\\[\\[(.+?)]]", Pattern.DOTALL);
  private static final Pattern COMMENT = Pattern.compile("%%.*?%%", Pattern.DOTALL);
  private static final Pattern OWN_FILE = Pattern.compile("/api/files/(\\d+)/([A-Za-z0-9._-]+)");

  private static final Pattern JOURNAL_LINK = Pattern.compile("(?i)(?:https?://[^/]+)?/app/journal[^/]*");
  private static final Pattern HOME_HOST = Pattern.compile(
      "(?i)[^.]+|\\[.*]|(?:127|10)\\.[\\d.]+|192\\.168\\.[\\d.]+|172\\.(?:1[6-9]|2\\d|3[01])\\.[\\d.]+|100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.[\\d.]+|.*\\.(?:local|lan|home|internal|localhost|ts\\.net|home\\.arpa)");
  private static final Pattern FILE_NAME = Pattern.compile("(?U)[^/\\n]*\\w\\.[A-Za-z][A-Za-z0-9]{1,4}");

  private static final Parser PARSER = Parser.builder()
      .extensions(List.of(TablesExtension.create(), AutolinkExtension.create())).build();
  private static final HtmlRenderer RENDERER = HtmlRenderer.builder()
      .extensions(List.of(TablesExtension.create())).escapeHtml(true).sanitizeUrls(true).build();

  /** Stored bytes of an attachment by note id and file name. */
  private final BiFunction<Long, String, Optional<byte[]>> attachments;
  private final PluginTaxonomyValidator taxonomyValidator;

  public GardenCompiler(BiFunction<Long, String, Optional<byte[]>> attachments) {
    this(attachments, defaultTaxonomyValidator());
  }

  public GardenCompiler(
      BiFunction<Long, String, Optional<byte[]>> attachments,
      PluginTaxonomyValidator taxonomyValidator) {
    this.attachments = attachments;
    this.taxonomyValidator = taxonomyValidator;
  }

  private static volatile PluginTaxonomyValidator defaultTaxonomyValidator;

  private static PluginTaxonomyValidator defaultTaxonomyValidator() {
    PluginTaxonomyValidator existing = defaultTaxonomyValidator;
    if (existing != null) return existing;
    PluginTaxonomyValidator validator = new PluginTaxonomyValidator();
    try {
      validator.loadDefaultDirectory();
    } catch (Exception ignored) {
      // Fail-closed: if no manifests loaded, any plugin_id reference is treated as restricted.
    }
    defaultTaxonomyValidator = validator;
    return validator;
  }

  /** @param all every note of one owner, private ones included */
  public Garden compile(Collection<Source> all) {
    return compile(all, List.of(), Surroundings.NONE);
  }

  public Garden compile(Collection<Source> all, Surroundings around) {
    return compile(all, List.of(), around);
  }

  /**
   * Compiles eligible public notes while enforcing ADR-009 and ADR-0013 {@code max_exposure}
   * custody guards across both notes and {@code plugin_state} records.
   */
  public Garden compile(
      Collection<Source> all, Collection<PluginStateRecord> pluginStates, Surroundings around) {
    Surroundings guardedSurroundings = mergeRestrictedPluginState(pluginStates, around);
    var labels = guardedSurroundings.names().stream().map(one -> slug(one.name())).collect(Collectors.toSet());
    var open = all.stream().filter(this::isPublicNote).sorted(Comparator.comparingLong(Source::id))
        .collect(Collectors.toCollection(ArrayList::new));
    var withheld = new TreeMap<Long, Finding>();
    while (true) {
      var build = render(open, guardedSurroundings.hosts(), labels);
      var names = new PrivateNames(all, open, guardedSurroundings);
      var rejected = new ArrayList<Source>();
      for (var note : open) {
        var reasons = new ArrayList<>(names.in(build.visible.get(note.id())));
        // The source too: a credential must not depend on how Markdown happens to render it.
        String text = build.visible.get(note.id()) + "\n" + body(note);
        GardenRedaction.secrets(text).forEach(kind -> reasons.add("contains credentials: " + kind));
        if (GardenRedaction.hasContactData(build.visible.get(note.id()))) reasons.add("contains contact data that could not be blanked");
        if (reasons.isEmpty()) continue;
        withheld.put(note.id(), new Finding(note.id(), note.title(), List.copyOf(reasons)));
        rejected.add(note);
      }
      // A withheld note is private now, so links to it and its title have to go as well.
      if (!rejected.isEmpty()) {
        open.removeAll(rejected);
        continue;
      }
      var warnings = new ArrayList<Finding>();
      for (var note : open) {
        var reasons = new ArrayList<>(build.notes.getOrDefault(note.id(), List.of()));
        reasons.addAll(names.ambiguousIn(build.visible.get(note.id())));
        if (!reasons.isEmpty()) warnings.add(new Finding(note.id(), note.title(), reasons));
      }
      return finish(build, List.copyOf(withheld.values()), warnings);
    }
  }

  /**
   * Unconditional ADR-009 and ADR-0013 custody gate: notes compiled from {@code engagement_airgap}
   * or {@code owner_private} KBs, owned by {@code personal_private} or {@code tlp_restricted}
   * plugins, carrying TLP above {@code CLEAR}, marked {@code visibility: private_vault}, or
   * carrying {@code public_garden_blocked: true} / {@code allow_public_garden_export: false} can
   * never enter {@code GET /api/garden/site.zip} even if another field says {@code public_garden}.
   */
  static boolean isCustodyBlocked(Source note) {
    return isCustodyBlocked(note, defaultTaxonomyValidator());
  }

  static boolean isCustodyBlocked(Source note, PluginTaxonomyValidator taxonomyValidator) {
    if (Boolean.TRUE.equals(note.publicGardenBlocked())) return true;
    if (note.custodyClass() != null && BLOCKED_CUSTODY_CLASSES.contains(note.custodyClass().trim().toLowerCase(Locale.ROOT))) {
      return true;
    }
    if (note.visibility() != null && "private_vault".equalsIgnoreCase(note.visibility().trim())) {
      return true;
    }
    if (!PluginCustodyPolicy.isPublicGardenEligible(
        note.pluginId(), note.pluginMaxExposure(), note.tlpLevel(), taxonomyValidator)) {
      return true;
    }
    var front = FRONTMATTER.matcher(text(note.markdown()));
    if (!front.find()) {
      return hasBlockedSimEnvelopeBlock(body(note), taxonomyValidator)
          || hasBlockedLaplaceCapsuleBlock(body(note), taxonomyValidator);
    }
    String header = front.group(1);
    var custody = CUSTODY_CLASS.matcher(header);
    while (custody.find()) {
      if (BLOCKED_CUSTODY_CLASSES.contains(custody.group(1).trim().toLowerCase(Locale.ROOT))) return true;
    }
    var blocked = PUBLIC_GARDEN_BLOCKED.matcher(header);
    while (blocked.find()) {
      if ("true".equalsIgnoreCase(blocked.group(1).trim())) return true;
    }
    var allowExport = ALLOW_GARDEN_EXPORT.matcher(header);
    while (allowExport.find()) {
      if ("false".equalsIgnoreCase(allowExport.group(1).trim())) return true;
    }
    var visibility = VISIBILITY.matcher(header);
    while (visibility.find()) {
      if ("private_vault".equalsIgnoreCase(visibility.group(1).trim())) return true;
    }
    var pluginIdHeader = PLUGIN_ID_HEADER.matcher(header);
    while (pluginIdHeader.find()) {
      if (!PluginCustodyPolicy.isPublicGardenEligible(
          pluginIdHeader.group(1).trim(), null, null, taxonomyValidator)) {
        return true;
      }
    }
    var exposureHeader = PLUGIN_MAX_EXPOSURE_HEADER.matcher(header);
    while (exposureHeader.find()) {
      if (!PluginCustodyPolicy.isPublicGardenEligible(
          null, exposureHeader.group(1).trim(), null, taxonomyValidator)) {
        return true;
      }
    }
    var tlpHeader = TLP_HEADER.matcher(header);
    while (tlpHeader.find()) {
      if (!PluginCustodyPolicy.isPublicGardenEligible(
          null, null, tlpHeader.group(1).trim(), taxonomyValidator)) {
        return true;
      }
    }
    return hasBlockedSimEnvelopeBlock(body(note), taxonomyValidator)
        || hasBlockedLaplaceCapsuleBlock(body(note), taxonomyValidator);
  }

  /**
   * ADR-0022 ({@code LAPLACE-313}): inspects embedded Markdown {@code laplace-capsule} /
   * {@code laplace.receipt-v1} / {@code laplace.transcript-v1} fenced blocks and blocks Public
   * Garden export fail-closed whenever a capsule carries {@code engagement_airgap},
   * {@code tlp_restricted}, {@code personal_private}, non-CLEAR TLP, missing custody metadata, or
   * an unverified Canary Double-Run ({@code epochs_diverged != 0}).
   */
  private static boolean hasBlockedLaplaceCapsuleBlock(
      String markdownBody, PluginTaxonomyValidator taxonomyValidator) {
    if (markdownBody == null || markdownBody.isBlank()) return false;
    var matcher = FENCED_BLOCK.matcher(markdownBody);
    while (matcher.find()) {
      String lang = matcher.group(1) == null ? "" : matcher.group(1).trim().toLowerCase(Locale.ROOT);
      String content = matcher.group(2) == null ? "" : matcher.group(2).trim();
      boolean isLaplaceFence =
          "laplace-capsule".equals(lang)
              || "laplace-receipt".equals(lang)
              || "laplace-transcript".equals(lang)
              || content.contains("\"laplace.receipt-v1\"")
              || content.contains("\"laplace.transcript-v1\"")
              || content.contains("\"engineering.laplace_trace_viewer\"")
              || content.contains("\"engineering.incident_postmortem_desk\"");
      if (!isLaplaceFence) continue;
      if (isSimEnvelopeJsonBlocked(content, taxonomyValidator)) {
        return true;
      }
      try {
        JsonNode node = JSON.readTree(content);
        JsonNode canary = node.path("canary_double_run");
        if (canary.isObject() && canary.path("epochs_diverged").asInt(0) != 0) {
          return true;
        }
      } catch (Exception unparseable) {
        return true;
      }
    }
    return false;
  }

  /**
   * ADR-0017 ({@code MODULO-230}, {@code MODULO-231}): inspects embedded Markdown
   * {@code engineering.sim_envelope_block} / {@code chora.receipt-v1} fenced blocks and blocks
   * Public Garden export fail-closed whenever a simulation block carries {@code personal_private},
   * {@code tlp_restricted}, {@code personal_vault}, {@code engagement_airgap}, non-CLEAR TLP,
   * {@code exploratory_assumptions: true}, {@code public_garden_blocked: true}, or missing/invalid
   * custody metadata.
   */
  private static boolean hasBlockedSimEnvelopeBlock(
      String markdownBody, PluginTaxonomyValidator taxonomyValidator) {
    if (markdownBody == null || markdownBody.isBlank()) return false;
    var matcher = FENCED_BLOCK.matcher(markdownBody);
    while (matcher.find()) {
      String lang = matcher.group(1) == null ? "" : matcher.group(1).trim().toLowerCase(Locale.ROOT);
      String content = matcher.group(2) == null ? "" : matcher.group(2).trim();
      boolean isSimFence =
          "chora-sim-envelope".equals(lang)
              || "chora-receipt".equals(lang)
              || "sim-envelope".equals(lang)
              || content.contains("\"chora.receipt-v1\"")
              || content.contains("\"engineering.sim_envelope_block\"");
      if (!isSimFence) continue;
      if (isSimEnvelopeJsonBlocked(content, taxonomyValidator)) {
        return true;
      }
    }
    return false;
  }

  private static boolean isSimEnvelopeJsonBlocked(
      String rawJson, PluginTaxonomyValidator taxonomyValidator) {
    if (rawJson == null || rawJson.isBlank()) return true;
    JsonNode node;
    try {
      node = JSON.readTree(rawJson);
    } catch (Exception unparseable) {
      // Fail-closed: corrupt simulation receipt block cannot enter Public Garden.
      return true;
    }
    if (node == null || !node.isObject()) return true;

    if (node.path("exploratory_assumptions").asBoolean(false)
        || node.path("exploratoryAssumptions").asBoolean(false)) {
      return true;
    }
    if (node.path("public_garden_blocked").asBoolean(false)
        || node.path("publicGardenBlocked").asBoolean(false)) {
      return true;
    }
    if (node.has("allow_public_garden_export") && !node.path("allow_public_garden_export").asBoolean(true)) {
      return true;
    }

    JsonNode custodyObj = node.path("custody").isObject() ? node.path("custody") : null;
    if (custodyObj != null && custodyObj.path("public_garden_blocked").asBoolean(false)) {
      return true;
    }

    String custodyClass = firstTextNode(node, "custody_class", "custodyClass");
    if (custodyClass.isEmpty() && custodyObj != null) {
      custodyClass = firstTextNode(custodyObj, "custody_class", "custodyClass");
    }
    String maxExposure = firstTextNode(node, "max_exposure", "maxExposure");
    if (maxExposure.isEmpty() && custodyObj != null) {
      maxExposure = firstTextNode(custodyObj, "max_exposure", "maxExposure");
    }
    String tlp = firstTextNode(node, "tlp", "tlp_level", "tlpLevel");
    if (tlp.isEmpty() && custodyObj != null) {
      tlp = firstTextNode(custodyObj, "tlp", "tlp_level", "tlpLevel");
    }

    // Fail-closed: simulation receipt blocks must explicitly declare a public custody_class.
    if (custodyClass.isEmpty()) return true;
    String normalizedCustody = custodyClass.toLowerCase(Locale.ROOT);
    if (BLOCKED_CUSTODY_CLASSES.contains(normalizedCustody)
        || !PUBLIC_SIM_CUSTODY_CLASSES.contains(normalizedCustody)) {
      return true;
    }
    if (!maxExposure.isEmpty() && !"public_eligible".equalsIgnoreCase(maxExposure)) {
      return true;
    }
    if (!tlp.isEmpty() && !PluginCustodyPolicy.isPublicGardenEligible(null, null, tlp, taxonomyValidator)) {
      return true;
    }
    String sourcePlugin = firstTextNode(node, "source_plugin", "owner_plugin");
    if (!sourcePlugin.isEmpty()
        && !PluginCustodyPolicy.isPublicGardenEligible(sourcePlugin, null, null, taxonomyValidator)) {
      return true;
    }
    return false;
  }

  private static String firstTextNode(JsonNode obj, String... names) {
    if (obj == null) return "";
    for (String name : names) {
      JsonNode child = obj.get(name);
      if (child != null && child.isTextual() && !child.asText().isBlank()) {
        return child.asText().strip();
      }
    }
    return "";
  }

  /** Whether a {@code plugin_state} record is structurally barred from Public Garden export. */
  public boolean isPluginStateCustodyBlocked(PluginStateRecord record) {
    if (record == null) return true;
    String effectivePluginId =
        (record.pluginId() != null && !record.pluginId().isBlank())
            ? record.pluginId()
            : record.namespace();
    return !PluginCustodyPolicy.isPublicGardenEligible(
        effectivePluginId, record.maxExposure(), record.tlpLevel(), taxonomyValidator);
  }

  private Surroundings mergeRestrictedPluginState(
      Collection<PluginStateRecord> pluginStates, Surroundings around) {
    if (pluginStates == null || pluginStates.isEmpty()) return around;
    var mergedNames = new ArrayList<Named>(around.names());
    for (var state : pluginStates) {
      if (isPluginStateCustodyBlocked(state)) {
        if (state.title() != null && !state.title().isBlank()) {
          mergedNames.add(new Named(Kind.JOURNAL, state.title()));
        }
        if (state.payloadPreview() != null && !state.payloadPreview().isBlank()) {
          mergedNames.add(new Named(Kind.JOURNAL, state.payloadPreview()));
        }
      }
    }
    return new Surroundings(mergedNames, around.hosts());
  }

  boolean isPublicNote(Source note) {
    if (isCustodyBlocked(note, taxonomyValidator)) return false;
    return hasUncontradictedPublicVisibility(note);
  }

  /** Public only if custody allows it, a place says so, and no place says otherwise. */
  static boolean isPublic(Source note) {
    if (isCustodyBlocked(note)) return false;
    return hasUncontradictedPublicVisibility(note);
  }

  private static boolean hasUncontradictedPublicVisibility(Source note) {
    var declared = new ArrayList<String>();
    if (note.visibility() != null) declared.add(note.visibility());
    var front = FRONTMATTER.matcher(text(note.markdown()));
    if (front.find()) {
      var line = VISIBILITY.matcher(front.group(1));
      while (line.find()) declared.add(line.group(1).trim());
    }
    return !declared.isEmpty() && declared.stream().allMatch(PUBLIC::equals);
  }

  static String slug(String title) {
    String ascii = Normalizer.normalize(text(title).replace("ß", "ss"), Normalizer.Form.NFKD).replaceAll("\\p{M}", "");
    String slug = ascii.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", "-").replaceAll("^-|-$", "");
    return slug.isEmpty() ? "note" : slug;
  }

  private static final class Build {
    final Map<Long, String> paths = new LinkedHashMap<>();
    final Map<Long, String> titles = new HashMap<>();
    final Map<Long, String> bodies = new HashMap<>();
    /** Text and attribute values of the page, as a reader or a crawler gets them. */
    final Map<Long, String> visible = new HashMap<>();
    final Map<Long, SortedSet<Long>> backlinks = new HashMap<>();
    final Map<Long, List<String>> notes = new HashMap<>();
    final Map<Long, SortedMap<String, byte[]>> images = new HashMap<>();
  }

  private Build render(List<Source> open, Set<String> hosts, Set<String> labels) {
    var build = new Build();
    var byTitle = new HashMap<String, Long>();
    var used = new HashSet<>(Set.of("index"));
    for (var note : open) {
      String title = GardenRedaction.blankContactData(text(note.title())).strip();
      String base = slug(title), slug = base;
      for (int i = 2; !used.add(slug); i++) slug = base + "-" + i;
      build.paths.put(note.id(), slug + ".html");
      build.titles.put(note.id(), title.isEmpty() ? "Untitled" : title);
      byTitle.putIfAbsent(text(note.title()).trim(), note.id());
    }
    for (var note : open) {
      String markdown = COMMENT.matcher(body(note)).replaceAll("");
      markdown = WIKI.matcher(markdown).replaceAll(match -> Matcher.quoteReplacement(wikiLink(match.group(1), byTitle)));
      var document = PARSER.parse(GardenRedaction.blankContactData(markdown));
      document.accept(new Cleaner(note.id(), build, hosts, labels));
      String html = RENDERER.render(document);
      build.bodies.put(note.id(), html);
      build.visible.put(note.id(), visible(build.titles.get(note.id()), html));
    }
    return build;
  }

  /** The same {@code target#heading|alias} syntax as the client. */
  private static String wikiLink(String inner, Map<String, Long> byTitle) {
    int bar = inner.indexOf('|');
    String alias = bar < 0 ? "" : inner.substring(bar + 1).trim();
    String reference = bar < 0 ? inner : inner.substring(0, bar);
    int hash = reference.indexOf('#');
    String heading = hash < 0 ? "" : reference.substring(hash + 1).trim();
    String target = (hash < 0 ? reference : reference.substring(0, hash)).trim();
    if (target.isEmpty()) return label(alias.isEmpty() ? heading : alias);
    Long id = byTitle.get(target);
    if (id == null) return alias.isEmpty() ? PRIVATE_LINK : label(alias);
    return "[" + label(!alias.isEmpty() ? alias : target) + "](garden:" + id + ")";
  }

  private static String label(String text) {
    return text.replaceAll("[\\[\\]\\\\<>]", "").replaceAll("\\s+", " ").trim();
  }

  /** Leaves nothing in the document that points into the workspace or was not meant to be seen. */
  private final class Cleaner extends AbstractVisitor {
    private final long note;
    private final Build build;
    private final Set<String> hosts, labels;

    Cleaner(long note, Build build, Set<String> hosts, Set<String> labels) {
      this.note = note;
      this.build = build;
      this.hosts = hosts;
      this.labels = labels;
    }

    @Override public void visit(HtmlBlock html) { html.unlink(); }

    @Override public void visit(HtmlInline html) { html.unlink(); }

    /** The info string of a fence would become an attribute; only a language name may. */
    @Override public void visit(FencedCodeBlock code) {
      String info = text(code.getInfo()).trim().split("\\s+")[0];
      code.setInfo(info.matches("[A-Za-z0-9+#-]{1,20}") ? info : "");
    }

    @Override public void visit(Link link) {
      visitChildren(link);
      String destination = text(link.getDestination());
      if (destination.matches("garden:\\d{1,18}")) {
        long target = Long.parseLong(destination.substring(7));
        if (build.paths.containsKey(target)) {
          link.setDestination(build.paths.get(target));
          link.setTitle(null);
          if (target != note) build.backlinks.computeIfAbsent(target, key -> new TreeSet<>()).add(note);
          return;
        }
      } else if (destination.matches("(?i)https?://[^/].*") && !home(destination)) {
        return;
      }
      // The label of a link into the workspace is often the name of what it leads to, or its address.
      String label = plain(link);
      if (label.strip().equals(destination.strip()) || JOURNAL_LINK.matcher(destination.split("[?#]", 2)[0]).matches()
          || labels.contains(slug(label)) || FILE_NAME.matcher(label.strip()).matches()) {
        link.insertBefore(new org.commonmark.node.Text(PRIVATE_LINK));
        link.unlink();
        return;
      }
      unwrap(link);
    }

    private boolean home(String destination) {
      try {
        String host = java.net.URI.create(destination.replaceFirst("(?s)[?#].*", "")).getHost();
        // An address that cannot be read is not one to publish.
        return host == null || hosts.contains(host.toLowerCase(Locale.ROOT)) || HOME_HOST.matcher(host).matches();
      } catch (IllegalArgumentException unreadable) {
        return !destination.replaceFirst("(?i)https?://", "").split("[/?#]", 2)[0].matches("(?i)[a-z0-9-]+(\\.[a-z0-9-]+)+(:\\d+)?")
            || hosts.stream().anyMatch(destination.toLowerCase(Locale.ROOT)::contains);
      }
    }

    private static String plain(Node node) {
      var text = new StringBuilder();
      node.accept(new AbstractVisitor() {
        @Override public void visit(org.commonmark.node.Text part) { text.append(part.getLiteral()); }

        @Override public void visit(org.commonmark.node.Code part) { text.append(part.getLiteral()); }

        @Override public void visit(org.commonmark.node.SoftLineBreak part) { text.append(' '); }
      });
      return text.toString();
    }

    /** An image that was dropped in is described by the name of its file until somebody writes something better. */
    private void withoutFileName(Image image) {
      String text = plain(image);
      if (!labels.contains(slug(text)) && !FILE_NAME.matcher(text.strip()).matches()) return;
      for (Node child = image.getFirstChild(); child != null; child = image.getFirstChild()) child.unlink();
    }

    @Override public void visit(Image image) {
      visitChildren(image);
      image.setTitle(null);
      withoutFileName(image);
      var file = OWN_FILE.matcher(text(image.getDestination()));
      if (file.matches() && file.group(1).equals(Long.toString(note))) {
        var clean = attachments.apply(note, file.group(2)).flatMap(GardenImages::clean);
        if (clean.isPresent()) {
          String path = "images/" + sha256(clean.get().bytes()).substring(0, 32) + "." + clean.get().extension();
          build.images.computeIfAbsent(note, key -> new TreeMap<>()).put(path, clean.get().bytes());
          image.setDestination(path);
          return;
        }
      }
      build.notes.computeIfAbsent(note, key -> new ArrayList<>())
          .add("an image was left out: only JPEG, PNG and GIF files attached to this note are published");
      unwrap(image);
    }

    private void unwrap(Node node) {
      for (Node child = node.getFirstChild(); child != null; child = node.getFirstChild()) node.insertBefore(child);
      node.unlink();
    }
  }

  /** Titles and slugs of the notes that are not published. */
  private static final class PrivateNames {
    /** By first word, so a page is read once however many private notes there are. */
    private final Map<String, Set<String>> distinctive = new HashMap<>();
    private final Map<String, Set<String>> ambiguous = new HashMap<>();

    private final Map<String, Set<String>> records = new HashMap<>();

    PrivateNames(Collection<Source> all, List<Source> open, Surroundings around) {
      var ids = open.stream().map(Source::id).collect(Collectors.toSet());
      var known = open.stream().map(note -> slug(note.title())).collect(Collectors.toSet());
      for (var note : all) {
        String slug = slug(note.title());
        if (ids.contains(note.id()) || known.contains(slug) || slug.equals("note") || slug.length() < 3) continue;
        // "Home" or "Ideas" is an ordinary word on somebody's page; "Acme merger" is not.
        var names = slug.contains("-") || slug.length() >= 12 ? distinctive : ambiguous;
        put(names, slug);
      }
      for (var one : around.names()) {
        String slug = slug(one.name());
        // One word is no name that anybody would recognise as an entry of the owner's.
        if (one.kind() == Kind.MEDIA || known.contains(slug) || !slug.contains("-")) continue;
        put(one.kind() == Kind.RECORD ? records : distinctive, slug);
      }
      around.hosts().stream().filter(host -> host.contains(".")).forEach(host -> put(distinctive, slug(host)));
    }

    private static void put(Map<String, Set<String>> names, String slug) {
      names.computeIfAbsent(slug.split("-", 2)[0], key -> new HashSet<>()).add(slug);
    }

    List<String> in(String page) {
      return hits(distinctive, page) ? List.of("names a private note, journal entry, file or address") : List.of();
    }

    List<String> ambiguousIn(String page) {
      var found = new ArrayList<String>();
      if (hits(ambiguous, page)) found.add("contains a word that is also the title of a private note");
      if (hits(records, page)) found.add("contains the name of an entry in your workspace");
      return found;
    }

    /** Compared as slugs, so case, accents, punctuation and line breaks make no difference. */
    private static boolean hits(Map<String, Set<String>> names, String page) {
      String text = slug(page) + "-";
      for (int start = 0, end; (end = text.indexOf('-', start)) >= 0; start = end + 1) {
        for (String name : names.getOrDefault(text.substring(start, end), Set.of())) {
          if (text.startsWith(name + "-", start)) return true;
        }
      }
      return false;
    }
  }

  private Garden finish(Build build, List<Finding> withheld, List<Finding> warnings) {
    var files = new TreeMap<String, byte[]>();
    var pages = new ArrayList<Page>();
    build.paths.forEach((id, path) -> {
      String title = build.titles.get(id);
      var links = build.backlinks.getOrDefault(id, Collections.emptySortedSet());
      String footer = links.isEmpty() ? "" : "<section><h2>Linked from</h2>" + list(links, build) + "</section>\n";
      files.put(path, page(title, "<p><a href=\"index.html\">Index</a></p>\n<article>\n<h1>" + escape(title) + "</h1>\n"
          + build.bodies.get(id) + "</article>\n" + footer));
      files.putAll(build.images.getOrDefault(id, Collections.emptySortedMap()));
      pages.add(new Page(id, title, path));
    });
    var alphabetical = build.paths.keySet().stream()
        .sorted(Comparator.comparing((Long id) -> build.titles.get(id).toLowerCase(Locale.ROOT)).thenComparing(id -> id)).toList();
    files.put("index.html", page("Garden", "<h1>Garden</h1>\n" + list(alphabetical, build)));
    files.put("style.css", STYLE.getBytes(StandardCharsets.UTF_8));
    String manifest = files.entrySet().stream().map(file -> sha256(file.getValue()) + "  " + file.getKey() + "\n").collect(Collectors.joining());
    byte[] sums = manifest.getBytes(StandardCharsets.UTF_8);
    files.put("SHA256SUMS", sums);
    return new Garden(Collections.unmodifiableSortedMap(files), List.copyOf(pages), withheld, List.copyOf(warnings), sha256(sums));
  }

  private static String list(Collection<Long> ids, Build build) {
    return ids.stream().map(id -> "<li><a href=\"" + escape(build.paths.get(id)) + "\">" + escape(build.titles.get(id)) + "</a></li>")
        .collect(Collectors.joining("\n", "<ul>\n", "\n</ul>\n"));
  }

  private static byte[] page(String title, String body) {
    return ("""
        <!DOCTYPE html>
        <html>
        <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'">
        <meta name="referrer" content="no-referrer">
        <title>""" + escape(title) + "</title>\n<link rel=\"stylesheet\" href=\"style.css\">\n</head>\n<body>\n" + body + "</body>\n</html>\n")
        .getBytes(StandardCharsets.UTF_8);
  }

  private static final String STYLE = """
      body { font-family: Georgia, serif; line-height: 1.7; max-width: 42rem; margin: 3rem auto; padding: 0 1rem; }
      img { max-width: 100%; }
      pre { overflow-x: auto; padding: 1rem; background: #f4f4f4; }
      table { border-collapse: collapse; }
      th, td { border: 1px solid #ccc; padding: 0.4rem 0.6rem; }
      """;

  private static String visible(String title, String html) {
    var parsed = Jsoup.parseBodyFragment(html);
    var text = new StringBuilder(title).append('\n').append(parsed.body().wholeText());
    // Emphasis inside a word splits it in the source but not for the reader; blocks do separate words.
    text.append('\n').append(parsed.body().text());
    parsed.body().getAllElements().forEach(element -> element.attributes().forEach(attribute -> {
      text.append('\n').append(attribute.getValue());
      try {
        text.append('\n').append(URLDecoder.decode(attribute.getValue(), StandardCharsets.UTF_8));
      } catch (IllegalArgumentException notEncoded) {
        // The value itself is already there.
      }
    }));
    return Normalizer.normalize(text, Normalizer.Form.NFKC).replaceAll("\\p{Cf}", "");
  }

  private static String body(Source note) {
    return FRONTMATTER.matcher(text(note.markdown())).replaceFirst("");
  }

  private static String text(String value) {
    return value == null ? "" : value;
  }

  private static String escape(String text) {
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
  }

  static String sha256(byte[] bytes) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    } catch (java.security.NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
}
