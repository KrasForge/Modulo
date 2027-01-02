package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.observability.HttpTracing;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.time.Duration;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/** One authenticated Noesis MCP session per request; credentials never reach the browser. */
@Service
public class NoesisIntakeBridge {
  public static final Set<String> TOOLS = Set.of(
      "discover_intake_modes", "preflight_intake_mode", "route_intake_mode",
      "start_intake_mode", "start_intake_research_topic", "inspect_research_project", "inspect_intake_mode",
      "list_intake_modes", "command_intake_mode", "export_intake_mode",
      "verify_intake_mode_export", "export_modulo_intake_handoff",
      "subscribe_intake_feed", "list_intake_feed_subscriptions", "refresh_intake_feed_inbox",
      "list_intake_feed_inbox", "inspect_intake_feed_item", "preview_intake_feed_signals",
      "save_intake_feed_signal_rule", "list_intake_feed_signal_rules",
      "preview_intake_feed_signal_rule", "mark_intake_feed_read", "decide_intake_feed_item",
      "annotate_intake_feed_item", "start_awareness_from_inbox", "triage_awareness_item",
      "triage_awareness_batch", "promote_awareness_item", "capture_exploration_page",
      "visit_exploration_feed_item", "inspect_exploration_source",
      "annotate_exploration_source", "suggest_exploration_sources",
      "decide_exploration_suggestion", "create_research_decision",
      "inspect_research_decision", "revise_research_decision",
      "calculate_decision_sensitivity", "start_problem_session", "record_problem_step",
      "promote_problem_playbook", "inspect_intake_playbook", "revise_intake_playbook",
      "start_guided_playbook_run", "inspect_guided_playbook_run",
      "command_guided_playbook_run", "create_practice_pack", "inspect_practice_pack",
      "revise_practice_pack", "list_due_practice", "start_practice_review",
      "inspect_practice_review", "command_practice_review", "export_practice_pack",
      "verify_practice_export", "start_intake_creation", "inspect_intake_creation",
      "command_intake_creation", "export_intake_creation",
      "scan_intake_maintenance", "start_intake_maintenance",
      "record_maintenance_finding", "assess_maintenance_health",
      "start_intake_iteration", "record_intake_iteration_outcome",
      "propose_intake_playbook_revision", "accept_intake_playbook_revision",
      "review_intake_iteration_stability");

  public static final String DISTILL_TOOL = "distill_session_artifacts";
  public static final String DEFAULT_ENCLAVE = "internal_eng";
  public static final Set<String> CANONICAL_ENCLAVES = Set.of(
      "engagement_airgap", "pdk_nda_airgap", "personal_vault", "internal_eng");
  public static final Set<String> RESTRICTED_CUSTODY_TIERS = Set.of(
      "engagement_airgap", "pdk_nda_airgap", "personal_vault");
  public static final Set<PosixFilePermission> OWNER_ONLY_PERMISSIONS = Set.of(
      PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
  private static final Map<String, Integer> TLP_ORDER = Map.of(
      "TLP:CLEAR", 0,
      "TLP:GREEN", 1,
      "TLP:AMBER", 2,
      "TLP:AMBER+STRICT", 3,
      "TLP:RED", 4);
  private static final List<String> CLOUD_PROFILE_HINTS = List.of(
      "cloud", "external", "remote", "openai", "anthropic", "gemini", "claude", "gpt", "saas");

  private static final String PROTOCOL = "2025-03-26";
  private static final int MAX_RESPONSE = 8_388_608;
  private static final int MAX_CREDENTIALS = 262_144;
  private static final int MAX_ARGUMENTS = 256_000;
  private final ObjectMapper json;
  private final HttpClient http;
  private final URI endpoint;
  private final Path credentialsFile;
  private final String defaultEnclave;
  private final AtomicInteger ids = new AtomicInteger();

  @Autowired
  public NoesisIntakeBridge(
      @Value("${noesis.intake.mcp-url:}") String url,
      @Value("${noesis.intake.credentials-file:}") String credentialsFile,
      @Value("${noesis.intake.ca-file:${noesis.tls.ca-file:}}") String caFile,
      @Value("${noesis.intake.client-cert-file:${noesis.tls.cert-file:}}") String certFile,
      @Value("${noesis.intake.client-key-file:${noesis.tls.key-file:}}") String keyFile,
      @Value("${noesis.intake.default-enclave:internal_eng}") String defaultEnclave) {
    this(new ObjectMapper(), url, credentialsFile, new NoesisTls.Settings(caFile, certFile, keyFile),
        defaultEnclave);
  }

  public NoesisIntakeBridge(
      String url, String credentialsFile, String caFile, String certFile, String keyFile) {
    this(new ObjectMapper(), url, credentialsFile, new NoesisTls.Settings(caFile, certFile, keyFile),
        DEFAULT_ENCLAVE);
  }

  NoesisIntakeBridge(ObjectMapper json, String url, String credentialsFile) {
    this(json, url, credentialsFile, NoesisTls.Settings.NONE, DEFAULT_ENCLAVE);
  }

  NoesisIntakeBridge(ObjectMapper json, String url, String credentialsFile, NoesisTls.Settings tls) {
    this(json, url, credentialsFile, tls, DEFAULT_ENCLAVE);
  }

  NoesisIntakeBridge(
      ObjectMapper json, String url, String credentialsFile, NoesisTls.Settings tls, String defaultEnclave) {
    this.json = json;
    this.endpoint = validateEndpoint(url);
    this.credentialsFile = credentialsFile == null || credentialsFile.isBlank() ? null : Path.of(credentialsFile);
    this.defaultEnclave = normalizeDefaultEnclave(defaultEnclave);
    HttpClient.Builder builder = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(5))
        .followRedirects(HttpClient.Redirect.NEVER)
        .proxy(new ProxySelector() {
          @Override public List<Proxy> select(URI uri) { return List.of(Proxy.NO_PROXY); }
          @Override public void connectFailed(URI uri, java.net.SocketAddress address, IOException error) {}
        });
    if (this.endpoint != null || (tls != null && !tls.isEmpty())) {
      NoesisTls.configure(builder, "noesis.intake", this.endpoint, tls);
    }
    this.http = builder.build();
  }

  private static String normalizeDefaultEnclave(String raw) {
    if (raw == null || raw.isBlank()) return DEFAULT_ENCLAVE;
    String normalized = raw.trim().toLowerCase(Locale.ROOT);
    if (!CANONICAL_ENCLAVES.contains(normalized)) {
      throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CONFIG_INVALID");
    }
    return normalized;
  }

  public static String normalizeEnclave(String raw) {
    if (raw == null || raw.isBlank()) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_INVALID");
    }
    String normalized = raw.trim().toLowerCase(Locale.ROOT);
    if (!CANONICAL_ENCLAVES.contains(normalized)) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_INVALID");
    }
    return normalized;
  }

  /** Derives the active enclave strictly from trusted server-side security context or config. */
  public String resolveServerEnclave() {
    return resolveServerEnclave(SecurityContextHolder.getContext().getAuthentication(), this.defaultEnclave);
  }

  public static String resolveServerEnclave(Authentication auth, String configuredDefault) {
    if (auth != null && auth.getPrincipal() instanceof Jwt jwt) {
      String claim = jwt.getClaimAsString("enclave");
      if (claim == null || claim.isBlank()) {
        claim = jwt.getClaimAsString("modulo_enclave");
      }
      if (claim != null && !claim.isBlank()) {
        return normalizeEnclave(claim);
      }
    }
    return normalizeEnclave(configuredDefault);
  }

  private static URI validateEndpoint(String url) {
    if (url == null || url.isBlank()) return null;
    URI uri;
    try { uri = URI.create(url); }
    catch (IllegalArgumentException e) { throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CONFIG_INVALID"); }
    boolean local = uri.getHost() != null &&
        Set.of("localhost", "127.0.0.1", "::1").contains(uri.getHost().toLowerCase(Locale.ROOT));
    if (uri.getHost() == null || uri.getUserInfo() != null || uri.getFragment() != null ||
        !("https".equals(uri.getScheme()) || (local && "http".equals(uri.getScheme())))) {
      throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CONFIG_INVALID");
    }
    return uri;
  }

  public boolean configured() { return endpoint != null && credentialsFile != null; }

  private String tokenFor(long userId, String enclave) {
    if (!configured()) throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_NOT_CONFIGURED");
    String normalizedEnclave = normalizeEnclave(enclave);
    try {
      if (!Files.isRegularFile(credentialsFile) || Files.size(credentialsFile) > MAX_CREDENTIALS) {
        throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_UNAVAILABLE");
      }
      try {
        Set<PosixFilePermission> permissions = Files.getPosixFilePermissions(credentialsFile);
        if (!OWNER_ONLY_PERMISSIONS.equals(permissions)) {
          throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_INSECURE");
        }
      } catch (UnsupportedOperationException e) {
        throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_INSECURE");
      }
      JsonNode root = json.readTree(Files.readAllBytes(credentialsFile));
      if (root == null || !root.isObject()) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIALS_SCHEMA_INVALID");
      }
      Iterator<Map.Entry<String, JsonNode>> fields = root.fields();
      while (fields.hasNext()) {
        JsonNode candidate = fields.next().getValue();
        if (!candidate.isObject() || candidate.has("token")) {
          throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_LEGACY_CREDENTIALS_REJECTED");
        }
      }
      JsonNode userEntry = root.path(Long.toString(userId));
      if (!userEntry.isObject()) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_USER_NOT_MAPPED");
      }
      JsonNode enclaveEntry = userEntry.path(normalizedEnclave);
      if (!enclaveEntry.isObject()) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_NOT_MAPPED");
      }
      JsonNode tokenNode = enclaveEntry.path("token");
      if (!tokenNode.isTextual()) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_USER_NOT_MAPPED");
      }
      String token = tokenNode.asText("");
      if (token.length() < 32 || token.length() > 4096) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_USER_NOT_MAPPED");
      }
      return token;
    } catch (BridgeException e) {
      throw e;
    } catch (IOException e) {
      throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_UNAVAILABLE");
    }
  }

  public JsonNode call(long userId, String tool, JsonNode arguments) {
    return call(userId, resolveServerEnclave(), tool, arguments);
  }

  public JsonNode call(long userId, String enclave, String tool, JsonNode arguments) {
    if (!TOOLS.contains(tool)) throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_TOOL_UNSUPPORTED");
    if (arguments == null || !arguments.isObject() || arguments.toString().length() > MAX_ARGUMENTS) {
      throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_ARGUMENTS_INVALID");
    }
    validateGroupBArguments(tool, arguments);
    String normalizedEnclave = normalizeEnclave(enclave);
    String token = tokenFor(userId, normalizedEnclave);
    boolean emitRemoteSpan = !RESTRICTED_CUSTODY_TIERS.contains(normalizedEnclave);
    return enforceGroupBResponse(tool, invokeTool(token, tool, arguments, emitRemoteSpan));
  }

  private static final Set<String> PROBLEM_STEP_KINDS = Set.of(
      "hypothesis", "proposal", "reported_attempt", "verification");
  private static final Set<String> CREATION_BLOCK_KINDS = Set.of(
      "cited_fact", "quote", "derived_figure", "author_thesis", "open_question");
  private static final Set<String> CREATION_EVIDENCE_KINDS = Set.of(
      "cited_fact", "quote", "derived_figure");
  private static final Set<String> NO_PUBLISH_TOOLS = Set.of(
      "start_intake_creation", "command_intake_creation", "export_intake_creation",
      "promote_problem_playbook", "start_guided_playbook_run", "command_guided_playbook_run");

  static void validateGroupBArguments(String tool, JsonNode arguments) {
    if (arguments == null || !arguments.isObject()) return;
    if ("record_problem_step".equals(tool) && arguments.has("kind") && !arguments.get("kind").isNull()) {
      String kind = arguments.get("kind").asText("");
      if (!PROBLEM_STEP_KINDS.contains(kind)) {
        throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_PROBLEM_STEP_KIND");
      }
      boolean hasObservation = arguments.has("observation") && !arguments.get("observation").isNull();
      boolean hasPassed = arguments.has("passed") && !arguments.get("passed").isNull();
      if ("hypothesis".equals(kind) || "proposal".equals(kind)) {
        if (hasObservation || hasPassed) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_PROBLEM_STEP_FIELDS");
        }
      } else {
        if (!hasObservation || arguments.get("observation").asText("").isBlank()) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_PROBLEM_STEP_FIELDS");
        }
        if ("verification".equals(kind) && (!hasPassed || !arguments.get("passed").isBoolean())) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_PROBLEM_STEP_FIELDS");
        }
        if ("reported_attempt".equals(kind) && hasPassed) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_PROBLEM_STEP_FIELDS");
        }
      }
    }
    if ("calculate_decision_sensitivity".equals(tool) || "revise_research_decision".equals(tool)) {
      JsonNode weights = arguments.path("weights");
      if (weights.isObject()) {
        Iterator<Map.Entry<String, JsonNode>> fields = weights.fields();
        while (fields.hasNext()) {
          JsonNode value = fields.next().getValue();
          if (!isValidDecimalNode(value)) {
            throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_DECIMAL_INPUT");
          }
        }
      }
    }
    if (NO_PUBLISH_TOOLS.contains(tool)
        && arguments.has("publication_authorized")
        && arguments.get("publication_authorized").asBoolean(false)) {
      throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_PUBLICATION_FORBIDDEN");
    }
    if ("start_intake_creation".equals(tool) || "command_intake_creation".equals(tool)) {
      JsonNode blocks = arguments.path("composition").path("blocks");
      if (blocks.isArray()) {
        for (JsonNode block : blocks) {
          if (!block.isObject()) {
            throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_COMPOSITION_BLOCK_KIND");
          }
          String kind = block.path("kind").asText("");
          if (!CREATION_BLOCK_KINDS.contains(kind)) {
            throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_INVALID_COMPOSITION_BLOCK_KIND");
          }
          if (CREATION_EVIDENCE_KINDS.contains(kind) && !hasBlockProvenance(block)) {
            throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_UNCITED_EVIDENCE_BLOCK");
          }
        }
      }
    }
  }

  private static boolean isValidDecimalNode(JsonNode node) {
    if (node == null || node.isNull() || node.isBoolean()) return false;
    if (node.isNumber()) return Double.isFinite(node.asDouble());
    if (node.isTextual()) {
      try {
        BigDecimal parsed = new BigDecimal(node.asText().trim());
        return parsed.scale() <= 100 && parsed.abs().compareTo(new BigDecimal("1e100")) <= 0;
      } catch (NumberFormatException ignored) {
        return false;
      }
    }
    return false;
  }

  private static boolean hasBlockProvenance(JsonNode block) {
    if (hasNonBlankText(block.path("citation"))) return true;
    if (hasNonBlankText(block.path("source"))) return true;
    if (hasNonBlankText(block.path("run_id"))) return true;
    JsonNode citations = block.path("citations");
    if (citations.isArray() && citations.size() > 0) {
      for (JsonNode entry : citations) {
        if (hasNonBlankText(entry)) return true;
      }
    }
    return false;
  }

  private static boolean hasNonBlankText(JsonNode node) {
    return node != null && node.isTextual() && !node.asText().isBlank();
  }

  static JsonNode enforceGroupBResponse(String tool, JsonNode result) {
    if (result != null && result.isObject() && NO_PUBLISH_TOOLS.contains(tool)) {
      if (result.path("publication_authorized").asBoolean(false)) {
        throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_PUBLICATION_UNAUTHORIZED_RESPONSE");
      }
      if (!result.has("publication_authorized") || result.get("publication_authorized").isNull()) {
        ((ObjectNode) result).put("publication_authorized", false);
      }
    }
    return result;
  }

  /** Dedicated non-intake path for {@code distill_session_artifacts} preserving custody & TLP fail-closed. */
  public JsonNode distill(long userId, String enclave, JsonNode request) {
    if (request == null || !request.isObject() || request.toString().length() > MAX_ARGUMENTS) {
      throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_ARGUMENTS_INVALID");
    }
    JsonNode rawBundle = request.path("session_bundle");
    if (!rawBundle.isObject() || rawBundle.path("session_id").asText("").isBlank()) {
      throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_ARGUMENTS_INVALID");
    }
    String sourceTier = requireCustodyTier(rawBundle.path("custody_tier"));
    String minTlp = RESTRICTED_CUSTODY_TIERS.contains(sourceTier) ? "TLP:RED" : "TLP:AMBER";
    String sourceTlp = resolveSourceTlp(rawBundle, minTlp);

    String requestedTargetTier = firstText(request, rawBundle, "target_custody_tier");
    if (requestedTargetTier != null) {
      String normalizedTargetTier = requireCustodyTier(requestedTargetTier);
      if (!sourceTier.equals(normalizedTargetTier)) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
      }
    }

    String requestedTargetTlp = firstText(request, rawBundle, "target_tlp");
    if (requestedTargetTlp != null) {
      String normalizedTargetTlp = normalizeTlp(requestedTargetTlp);
      if (TLP_ORDER.get(normalizedTargetTlp) < TLP_ORDER.get(sourceTlp)) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
      }
      requestedTargetTlp = normalizedTargetTlp;
    }

    boolean allowCloud = request.path("allow_cloud_llm").asBoolean(false)
        || rawBundle.path("allow_cloud_llm").asBoolean(false);
    String modelProfile = firstText(request, rawBundle, "model_profile");
    boolean restricted = RESTRICTED_CUSTODY_TIERS.contains(sourceTier);
    if (restricted && (allowCloud || isCloudModelProfile(modelProfile))) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
    }

    String normalizedEnclave = normalizeEnclave(enclave);
    String token = tokenFor(userId, normalizedEnclave);

    ObjectNode bundleCopy = ((ObjectNode) rawBundle).deepCopy();
    bundleCopy.put("custody_tier", sourceTier);
    bundleCopy.put("tlp_level", sourceTlp);
    if (restricted) {
      bundleCopy.put("allow_cloud_llm", false);
    }

    ObjectNode outbound = json.createObjectNode();
    outbound.set("session_bundle", bundleCopy);
    outbound.put("target_custody_tier", sourceTier);
    if (requestedTargetTlp != null) outbound.put("target_tlp", requestedTargetTlp);
    if (modelProfile != null) outbound.put("model_profile", modelProfile);
    outbound.put("allow_cloud_llm", !restricted && allowCloud);

    // OBS-INV-02: never emit a remote OTLP span for restricted custody tiers.
    boolean emitRemoteSpan = !restricted && !RESTRICTED_CUSTODY_TIERS.contains(normalizedEnclave);
    return invokeTool(token, DISTILL_TOOL, outbound, emitRemoteSpan);
  }

  private static String requireCustodyTier(JsonNode node) {
    if (!node.isTextual()) throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
    return requireCustodyTier(node.asText());
  }

  private static String requireCustodyTier(String raw) {
    if (raw == null || raw.isBlank()) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
    }
    String normalized = raw.trim().toLowerCase(Locale.ROOT);
    if (!CANONICAL_ENCLAVES.contains(normalized)) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
    }
    return normalized;
  }

  private static String resolveSourceTlp(JsonNode bundle, String minTlp) {
    String raw = null;
    if (bundle.hasNonNull("tlp_level")) raw = bundle.path("tlp_level").asText("");
    else if (bundle.hasNonNull("source_tlp")) raw = bundle.path("source_tlp").asText("");
    if (raw == null || raw.isBlank()) return minTlp;
    String normalized = normalizeTlp(raw);
    if (TLP_ORDER.get(normalized) < TLP_ORDER.get(minTlp)) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
    }
    return normalized;
  }

  private static String normalizeTlp(String raw) {
    String upper = raw.trim().toUpperCase(Locale.ROOT);
    if (!TLP_ORDER.containsKey(upper)) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "CUSTODY_EGRESS_DENIED");
    }
    return upper;
  }

  private static String firstText(JsonNode primary, JsonNode secondary, String field) {
    if (primary.hasNonNull(field) && primary.path(field).isTextual()) {
      String value = primary.path(field).asText().trim();
      if (!value.isEmpty()) return value;
    }
    if (secondary.hasNonNull(field) && secondary.path(field).isTextual()) {
      String value = secondary.path(field).asText().trim();
      if (!value.isEmpty()) return value;
    }
    return null;
  }

  private static boolean isCloudModelProfile(String modelProfile) {
    if (modelProfile == null || modelProfile.isBlank()) return false;
    String lower = modelProfile.trim().toLowerCase(Locale.ROOT);
    for (String hint : CLOUD_PROFILE_HINTS) {
      if (lower.contains(hint)) return true;
    }
    return false;
  }

  private JsonNode invokeTool(String token, String tool, JsonNode arguments, boolean emitRemoteSpan) {
    int initializeId = ids.incrementAndGet();
    int callId = ids.incrementAndGet();
    try {
      JsonNode initialized = send(token, null, Map.of(
          "jsonrpc", "2.0", "id", initializeId, "method", "initialize",
          "params", Map.of("protocolVersion", PROTOCOL, "capabilities", Map.of(),
              "clientInfo", Map.of("name", "Modulo", "version", "1.0"))), emitRemoteSpan);
      if (initialized.path("result").path("protocolVersion").asText("").isBlank()) {
        throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_HANDSHAKE_FAILED");
      }
      String sessionId = lastSessionId.get();
      send(token, sessionId, Map.of("jsonrpc", "2.0", "method", "notifications/initialized"), emitRemoteSpan);
      JsonNode response = send(token, sessionId, Map.of(
          "jsonrpc", "2.0", "id", callId, "method", "tools/call",
          "params", Map.of("name", tool, "arguments", arguments)), emitRemoteSpan);
      if (!response.path("error").isMissingNode()) {
        throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_MCP_ERROR");
      }
      JsonNode result = response.path("result");
      boolean toolError = result.path("isError").asBoolean(false);
      JsonNode structured = result.path("structuredContent");
      if (!toolError && !structured.isMissingNode()) return structured;
      JsonNode content = result.path("content");
      if (content.isArray() && content.size() > 0 && content.get(0).path("type").asText().equals("text")) {
        String text = content.get(0).path("text").asText();
        try {
          JsonNode parsed = json.readTree(text);
          if (!toolError || parsed.isObject()) return parsed;
        } catch (IOException ignored) {
          if (toolError) throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_TOOL_ERROR");
        }
      }
      if (toolError) throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_TOOL_ERROR");
      throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_RESULT_INVALID");
    } catch (BridgeException e) {
      throw e;
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_INTERRUPTED");
    } catch (Exception e) {
      throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_UNAVAILABLE");
    } finally {
      lastSessionId.remove();
    }
  }

  private final ThreadLocal<String> lastSessionId = new ThreadLocal<>();

  private JsonNode send(String token, String sessionId, Object body, boolean emitRemoteSpan)
      throws IOException, InterruptedException {
    HttpRequest.Builder request = HttpRequest.newBuilder(endpoint)
        .timeout(Duration.ofSeconds(20))
        .header("Authorization", "Bearer " + token)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream")
        .header("MCP-Protocol-Version", PROTOCOL);
    if (sessionId != null && !sessionId.isBlank()) request.header("Mcp-Session-Id", sessionId);
    HttpRequest built = request.POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body))).build();
    HttpResponse<InputStream> response = emitRemoteSpan
        ? HttpTracing.send(http, built, HttpResponse.BodyHandlers.ofInputStream())
        : http.send(built, HttpResponse.BodyHandlers.ofInputStream());
    try (InputStream input = response.body()) {
      byte[] bytes = input.readNBytes(MAX_RESPONSE + 1);
      if (bytes.length > MAX_RESPONSE) throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_RESPONSE_TOO_LARGE");
      if (response.statusCode() == 202) return json.createObjectNode();
      if (response.statusCode() != 200) throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_HTTP_ERROR");
      response.headers().firstValue("mcp-session-id").ifPresent(lastSessionId::set);
      String text = new String(bytes, StandardCharsets.UTF_8);
      if (response.headers().firstValue("content-type").orElse("").startsWith("application/json")) {
        return json.readTree(text);
      }
      for (String line : text.split("\\R")) {
        if (line.startsWith("data: ")) {
          JsonNode event = json.readTree(line.substring(6));
          if (event.has("result") || event.has("error")) return event;
        }
      }
      throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_RESULT_INVALID");
    }
  }

  public static class BridgeException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    public BridgeException(HttpStatus status, String code) {
      super(code);
      this.status = status;
      this.code = code;
    }
    public HttpStatus status() { return status; }
    public String code() { return code; }
  }
}
