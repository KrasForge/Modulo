package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.observability.HttpTracing;
import java.io.IOException;
import java.io.InputStream;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.time.Duration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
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
  public static final String DEFAULT_NAMESPACE = "internal_eng";
  public static final int MAX_REFERENCES = 1000;
  public static final int MAX_WORKSPACE_LINKS = 20;
  public static final int MAX_PLUGIN_LINKS = 20;
  public static final Set<String> CANONICAL_ENCLAVES = Set.of(
      "engagement_airgap", "pdk_nda_airgap", "personal_vault", "internal_eng");
  public static final Set<String> RESTRICTED_CUSTODY_TIERS = Set.of(
      "engagement_airgap", "pdk_nda_airgap", "personal_vault");
  public static final Set<PosixFilePermission> OWNER_ONLY_PERMISSIONS = Set.of(
      PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
  public static final List<String> V2_MODE_SLUGS = List.of(
      "awareness", "exploration", "deep_research", "decision_support", "problem_solving",
      "creation", "externalization", "internalization", "iteration", "maintenance");
  private static final Set<String> V2_FALLBACK_CODES = Set.of(
      "NOESIS_TOOL_ERROR", "NOESIS_MCP_ERROR", "NOESIS_RESULT_INVALID");
  private static final Set<String> ACTIVE_OR_PAUSED_STATUSES = Set.of("active", "paused");
  private static final Map<String, String> TOOL_REQUIRED_SCOPES = loadToolRequiredScopes();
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

  /** Returns the validated enclave claim from the current JWT principal, or null if absent. */
  public String resolveJwtEnclave() {
    return resolveJwtEnclave(SecurityContextHolder.getContext().getAuthentication());
  }

  public static String resolveJwtEnclave(Authentication auth) {
    if (auth != null && auth.getPrincipal() instanceof Jwt jwt) {
      String claim = jwt.getClaimAsString("enclave");
      if (claim == null || claim.isBlank()) {
        claim = jwt.getClaimAsString("modulo_enclave");
      }
      if (claim != null && !claim.isBlank()) {
        return normalizeEnclave(claim);
      }
    }
    return null;
  }

  public static String resolveServerEnclave(Authentication auth, String configuredDefault) {
    String jwtEnclave = resolveJwtEnclave(auth);
    return jwtEnclave != null ? jwtEnclave : normalizeEnclave(configuredDefault);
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

  private static Map<String, String> loadToolRequiredScopes() {
    Map<String, String> scopes = new HashMap<>();
    try {
      JsonNode contract = NoesisToolContractValidator.loadFromClasspath(new ObjectMapper());
      for (String section : List.of("allowlist", "separate_endpoint")) {
        JsonNode entries = contract.path(section);
        if (!entries.isArray()) continue;
        for (JsonNode entry : entries) {
          String name = entry.path("name").asText("");
          String requiredScope = entry.path("required_scope").asText("");
          if (!name.isBlank() && !requiredScope.isBlank()) {
            scopes.put(name, requiredScope);
          }
        }
      }
      return Map.copyOf(scopes);
    } catch (IOException e) {
      throw new IllegalStateException("Failed to load Noesis tool contract scopes", e);
    }
  }

  public static String requiredScopeFor(String tool) {
    return tool == null ? null : TOOL_REQUIRED_SCOPES.get(tool);
  }

  private String tokenFor(long userId, String custodyTier, String... requiredScopes) {
    if (!configured()) throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_NOT_CONFIGURED");
    String normalizedEnclave = normalizeEnclave(custodyTier);
    try {
      if (!Files.isRegularFile(credentialsFile, LinkOption.NOFOLLOW_LINKS)
          || Files.size(credentialsFile) > MAX_CREDENTIALS) {
        throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_UNAVAILABLE");
      }
      try {
        Set<PosixFilePermission> permissions =
            Files.getPosixFilePermissions(credentialsFile, LinkOption.NOFOLLOW_LINKS);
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
      if (token.length() < 32 || token.length() > 4096 || containsWhitespace(token)) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_USER_NOT_MAPPED");
      }
      validateCredentialScope(enclaveEntry, normalizedEnclave, requiredScopes);
      return token;
    } catch (BridgeException e) {
      throw e;
    } catch (IOException e) {
      throw new BridgeException(HttpStatus.SERVICE_UNAVAILABLE, "NOESIS_CREDENTIALS_UNAVAILABLE");
    }
  }

  private static boolean containsWhitespace(String value) {
    for (int i = 0; i < value.length(); i++) {
      if (Character.isWhitespace(value.charAt(i))) return true;
    }
    return false;
  }

  private static void validateCredentialScope(
      JsonNode enclaveEntry, String normalizedEnclave, String... requiredScopes) {
    if (enclaveEntry.has("custody_tier")) {
      JsonNode tierNode = enclaveEntry.path("custody_tier");
      if (!tierNode.isTextual() || !normalizedEnclave.equals(normalizeEnclave(tierNode.asText()))) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
      }
    }
    if (enclaveEntry.has("enclave")) {
      JsonNode declaredNode = enclaveEntry.path("enclave");
      if (!declaredNode.isTextual()
          || !normalizedEnclave.equals(normalizeEnclave(declaredNode.asText()))) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
      }
    }
    if (enclaveEntry.has("allowed_enclaves")) {
      JsonNode allowedNode = enclaveEntry.path("allowed_enclaves");
      if (!allowedNode.isArray()) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
      }
      boolean allowedMatch = false;
      for (JsonNode item : allowedNode) {
        if (!item.isTextual()) {
          throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
        }
        if (normalizedEnclave.equals(normalizeEnclave(item.asText()))) {
          allowedMatch = true;
        }
      }
      if (!allowedMatch) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
      }
    }
    if (enclaveEntry.has("scopes")) {
      JsonNode scopesNode = enclaveEntry.path("scopes");
      if (!scopesNode.isArray()) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
      }
      Set<String> grantedScopes = new HashSet<>();
      boolean hasNamespaceScope = false;
      for (JsonNode scopeNode : scopesNode) {
        if (!scopeNode.isTextual()) {
          throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
        }
        String scope = scopeNode.asText("").trim();
        if (scope.isEmpty()) {
          throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
        }
        if (scope.startsWith("namespace:")) {
          hasNamespaceScope = true;
        }
        grantedScopes.add(scope);
      }
      if (hasNamespaceScope && !grantedScopes.contains("namespace:" + normalizedEnclave)) {
        throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
      }
      if (requiredScopes != null) {
        for (String required : requiredScopes) {
          if (required != null && !required.isBlank() && !grantedScopes.contains(required)) {
            throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_CREDENTIAL_SCOPE_DENIED");
          }
        }
      }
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
    String normalizedEnclave = normalizeEnclave(enclave);
    JsonNode validatedArguments = validateIntakeLedgerArguments(tool, arguments, normalizedEnclave);
    String token = tokenFor(userId, normalizedEnclave, requiredScopeFor(tool));
    boolean emitRemoteSpan = !RESTRICTED_CUSTODY_TIERS.contains(normalizedEnclave);
    JsonNode result = invokeTool(token, tool, validatedArguments, emitRemoteSpan);
    if ("list_intake_modes".equals(tool)) {
      return filterListIntakeModesResult(result, normalizedEnclave);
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
    String token = tokenFor(userId, normalizedEnclave, requiredScopeFor(DISTILL_TOOL));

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

  /**
   * Executes unified preflight across all 10 intake modes plus active/paused sessions from
   * {@code list_intake_modes(namespace=activeEnclave)} inside a single MCP session.
   */
  public JsonNode preflight(long userId, String enclave, List<String> modeSlugs) {
    String normalizedEnclave = normalizeEnclave(enclave);
    List<String> requestedModes = (modeSlugs == null || modeSlugs.isEmpty()) ? V2_MODE_SLUGS : modeSlugs;
    String token = tokenFor(
        userId,
        normalizedEnclave,
        requiredScopeFor("preflight_intake_mode"),
        requiredScopeFor("list_intake_modes"));
    boolean emitRemoteSpan = !RESTRICTED_CUSTODY_TIERS.contains(normalizedEnclave);
    try {
      String sessionId = openMcpSession(token, emitRemoteSpan);
      JsonNode initial;
      try {
        initial = callInSession(
            token,
            sessionId,
            "preflight_intake_mode",
            json.createObjectNode().put("namespace", normalizedEnclave),
            emitRemoteSpan);
      } catch (BridgeException error) {
        if (V2_FALLBACK_CODES.contains(error.code())) {
          return fallbackPerModeV2Preflight(token, sessionId, normalizedEnclave, requestedModes, emitRemoteSpan);
        }
        throw error;
      }

      if ("noesis-intake-preflight-v2".equals(initial.path("contract").asText())
          && initial.path("modes").isArray()) {
        return buildUnifiedV2Preflight(token, sessionId, normalizedEnclave, requestedModes, initial, emitRemoteSpan);
      }
      if ("noesis-intake-readiness-v1".equals(initial.path("contract").asText())
          && initial.path("modes").isArray()
          && initial.path("source_mode").isTextual()
          && initial.path("enabled_feed_subscription_count").isNumber()) {
        return buildV1Preflight(token, sessionId, normalizedEnclave, initial, emitRemoteSpan);
      }
      String errorCode = initial.path("error").path("code").asText("");
      if (!errorCode.isBlank()) {
        return preflightError(errorCode);
      }
      return preflightError("NOESIS_READINESS_INVALID");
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

  private ObjectNode buildUnifiedV2Preflight(
      String token,
      String sessionId,
      String activeEnclave,
      List<String> requestedModes,
      JsonNode initial,
      boolean emitRemoteSpan)
      throws IOException, InterruptedException {
    Map<String, JsonNode> bySlug = new LinkedHashMap<>();
    for (JsonNode entry : initial.path("modes")) {
      if (!entry.isObject()) return preflightError("NOESIS_READINESS_INVALID");
      String entryContract = entry.path("contract").asText("");
      if (!entryContract.isBlank() && !"noesis-intake-preflight-v2".equals(entryContract)) {
        return preflightError("NOESIS_READINESS_INVALID");
      }
      String slug = extractModeSlug(entry);
      if (slug.isBlank()) return preflightError("NOESIS_READINESS_INVALID");
      bySlug.put(slug, entry);
    }
    ObjectNode assembled = assembleV2PreflightPayload(activeEnclave, requestedModes, bySlug);
    if (!assembled.path("available").asBoolean(false)) {
      return assembled;
    }
    JsonNode sessionsNode = initial.has("sessions")
        ? initial
        : callInSession(
            token,
            sessionId,
            "list_intake_modes",
            json.createObjectNode().put("namespace", activeEnclave),
            emitRemoteSpan);
    return attachSessionsOrError(assembled, sessionsNode, activeEnclave);
  }

  private ObjectNode fallbackPerModeV2Preflight(
      String token,
      String sessionId,
      String activeEnclave,
      List<String> requestedModes,
      boolean emitRemoteSpan)
      throws IOException, InterruptedException {
    Map<String, JsonNode> bySlug = new LinkedHashMap<>();
    for (String slug : requestedModes) {
      JsonNode entry = callInSession(
          token,
          sessionId,
          "preflight_intake_mode",
          json.createObjectNode().put("mode", slug),
          emitRemoteSpan);
      if (!"noesis-intake-preflight-v2".equals(entry.path("contract").asText())) {
        String reason = entry.path("error").path("code").asText("NOESIS_READINESS_INVALID");
        return preflightError(reason);
      }
      bySlug.put(slug, entry);
    }
    ObjectNode assembled = assembleV2PreflightPayload(activeEnclave, requestedModes, bySlug);
    if (!assembled.path("available").asBoolean(false)) {
      return assembled;
    }
    JsonNode listResult = callInSession(
        token,
        sessionId,
        "list_intake_modes",
        json.createObjectNode().put("namespace", activeEnclave),
        emitRemoteSpan);
    return attachSessionsOrError(assembled, listResult, activeEnclave);
  }

  private ObjectNode buildV1Preflight(
      String token,
      String sessionId,
      String activeEnclave,
      JsonNode readiness,
      boolean emitRemoteSpan)
      throws IOException, InterruptedException {
    JsonNode discovery = callInSession(
        token, sessionId, "discover_intake_modes", json.createObjectNode(), emitRemoteSpan);
    JsonNode listResult = callInSession(
        token,
        sessionId,
        "list_intake_modes",
        json.createObjectNode().put("namespace", activeEnclave),
        emitRemoteSpan);
    ObjectNode out = json.createObjectNode();
    out.put("available", true);
    out.put("enclave", activeEnclave);
    out.put("namespace", activeEnclave);
    out.set("discovery", discovery);
    out.set("readiness", readiness);
    return attachSessionsOrError(out, listResult, activeEnclave);
  }

  private ObjectNode assembleV2PreflightPayload(
      String activeEnclave, List<String> requestedModes, Map<String, JsonNode> bySlug) {
    ObjectNode readiness = json.createObjectNode();
    readiness.put("contract", "noesis-intake-readiness-v1");
    readiness.put("source_mode", "noesis_v2_engine");
    readiness.put("enabled_feed_subscription_count", 0);
    readiness.put("namespace", activeEnclave);
    readiness.put("enclave", activeEnclave);
    ArrayNode readinessModes = readiness.putArray("modes");

    ObjectNode discovery = json.createObjectNode();
    discovery.put("contract", "noesis-intake-modes-v2");
    ArrayNode discoveryModes = discovery.putArray("modes");

    ArrayNode rawV2Modes = json.createArrayNode();
    for (String slug : requestedModes) {
      JsonNode entry = bySlug.get(slug);
      if (entry == null || !entry.isObject()) {
        return preflightError("NOESIS_READINESS_INVALID");
      }
      JsonNode spec = entry.path("mode_spec");
      String label = spec.path("label").asText("").isBlank() ? slug : spec.path("label").asText();
      boolean ready = entry.path("ready").asBoolean(false);

      ObjectNode modeNode = readinessModes.addObject();
      modeNode.put("contract", "noesis-intake-preflight-v2");
      modeNode.put("mode", label);
      modeNode.put("slug", slug);
      modeNode.put("ready", ready);
      modeNode.put("native_start_possible", ready);
      modeNode.put("complete_journey_ready", ready);
      ArrayNode blockers = modeNode.putArray("blockers");
      for (JsonNode blocker : entry.path("blockers")) {
        String detail = blocker.path("detail").asText(blocker.path("code").asText(blocker.asText("")));
        if (!detail.isBlank()) blockers.add(detail);
      }

      ObjectNode rawEntry = ((ObjectNode) entry).deepCopy();
      rawEntry.put("contract", "noesis-intake-preflight-v2");
      if (!rawEntry.has("slug")) rawEntry.put("slug", slug);
      rawV2Modes.add(rawEntry);

      if (spec.isObject()) discoveryModes.add(spec);
    }

    ObjectNode out = json.createObjectNode();
    out.put("available", true);
    out.put("contract", "noesis-intake-preflight-v2");
    out.put("enclave", activeEnclave);
    out.put("namespace", activeEnclave);
    out.set("discovery", discovery);
    out.set("readiness", readiness);
    out.set("modes", rawV2Modes);
    return out;
  }

  private ObjectNode attachSessionsOrError(
      ObjectNode target, JsonNode listResult, String activeEnclave) {
    if (listResult == null || !listResult.isObject()) {
      return preflightError("NOESIS_RESULT_INVALID");
    }
    String errorCode = listResult.path("error").path("code").asText("");
    if (!errorCode.isBlank()) {
      return preflightError(errorCode);
    }
    JsonNode source;
    if (listResult.has("sessions")) {
      source = listResult.path("sessions");
    } else if (listResult.has("items")) {
      source = listResult.path("items");
    } else {
      target.putArray("sessions");
      return target;
    }
    if (!source.isArray()) {
      return preflightError("NOESIS_RESULT_INVALID");
    }
    ArrayNode filtered = target.putArray("sessions");
    for (JsonNode session : source) {
      if (!session.isObject()) continue;
      String status = session.path("status").asText("").trim().toLowerCase(Locale.ROOT);
      if (!ACTIVE_OR_PAUSED_STATUSES.contains(status)) continue;
      if (!isSessionInEnclave(session, activeEnclave)) continue;
      filtered.add(session);
    }
    return target;
  }

  private JsonNode filterListIntakeModesResult(JsonNode result, String activeEnclave) {
    if (result == null || !result.isObject() || !result.has("sessions")) {
      return result;
    }
    JsonNode sessions = result.get("sessions");
    if (!sessions.isArray()) {
      return result;
    }
    ObjectNode copy = ((ObjectNode) result).deepCopy();
    ArrayNode filtered = copy.putArray("sessions");
    for (JsonNode session : sessions) {
      if (!session.isObject() || isSessionInEnclave(session, activeEnclave)) {
        filtered.add(session);
      }
    }
    return copy;
  }

  private static boolean isSessionInEnclave(JsonNode session, String activeEnclave) {
    for (String field : List.of("namespace", "enclave", "custody_tier")) {
      JsonNode value = session.path(field);
      if (value.isTextual()) {
        String declared = value.asText("").trim().toLowerCase(Locale.ROOT);
        if (!declared.isEmpty() && !activeEnclave.equals(declared)) {
          return false;
        }
      }
    }
    return true;
  }

  private static String extractModeSlug(JsonNode entry) {
    for (String candidate : List.of(
        entry.path("slug").asText(""),
        entry.path("mode").asText(""),
        entry.path("mode_spec").path("mode").asText(""))) {
      String trimmed = candidate.trim();
      if (!trimmed.isEmpty()) return trimmed;
    }
    return "";
  }

  private ObjectNode preflightError(String reason) {
    ObjectNode out = json.createObjectNode();
    out.put("available", false);
    out.put("reason", reason);
    return out;
  }

  private JsonNode invokeTool(String token, String tool, JsonNode arguments, boolean emitRemoteSpan) {
    try {
      String sessionId = openMcpSession(token, emitRemoteSpan);
      return callInSession(token, sessionId, tool, arguments, emitRemoteSpan);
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

  private String openMcpSession(String token, boolean emitRemoteSpan)
      throws IOException, InterruptedException {
    int initializeId = ids.incrementAndGet();
    JsonNode initialized = send(token, null, Map.of(
        "jsonrpc", "2.0", "id", initializeId, "method", "initialize",
        "params", Map.of("protocolVersion", PROTOCOL, "capabilities", Map.of(),
            "clientInfo", Map.of("name", "Modulo", "version", "1.0"))), emitRemoteSpan);
    if (initialized.path("result").path("protocolVersion").asText("").isBlank()) {
      throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_HANDSHAKE_FAILED");
    }
    String sessionId = lastSessionId.get();
    send(token, sessionId, Map.of("jsonrpc", "2.0", "method", "notifications/initialized"), emitRemoteSpan);
    return sessionId;
  }

  private JsonNode callInSession(
      String token, String sessionId, String tool, JsonNode arguments, boolean emitRemoteSpan)
      throws IOException, InterruptedException {
    int callId = ids.incrementAndGet();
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
        if (toolError) throwIfLedgerError(parsed);
        if (!toolError || parsed.isObject()) return parsed;
      } catch (IOException ignored) {
        if (toolError) {
          throwIfLedgerErrorText(text);
          throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_TOOL_ERROR");
        }
      }
    }
    if (toolError) throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_TOOL_ERROR");
    throw new BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_RESULT_INVALID");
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
      if (response.statusCode() == 403) throw new BridgeException(HttpStatus.FORBIDDEN, "unauthorized");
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

  private JsonNode validateIntakeLedgerArguments(
      String tool, JsonNode arguments, String normalizedEnclave) {
    if ("list_intake_modes".equals(tool)) {
      JsonNode enclaveArg = arguments.get("enclave");
      if (enclaveArg != null && !enclaveArg.isNull()) {
        if (!enclaveArg.isTextual()) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_ARGUMENTS_INVALID");
        }
        String declaredEnclave = enclaveArg.asText("").trim().toLowerCase(Locale.ROOT);
        if (!declaredEnclave.isEmpty() && !normalizedEnclave.equals(declaredEnclave)) {
          throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
        }
      }
      JsonNode cursor = arguments.get("cursor");
      if (cursor != null && !cursor.isNull()) {
        if (!cursor.isTextual() || cursor.asText("").isBlank()) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CURSOR_INVALID");
        }
      }
      JsonNode limit = arguments.get("limit");
      if (limit != null && !limit.isNull()) {
        if (!limit.isIntegralNumber()
            || !limit.canConvertToInt()
            || limit.asInt() < 1
            || limit.asInt() > 100) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_LIMIT_INVALID");
        }
      }
      JsonNode ns = arguments.get("namespace");
      if (ns != null && !ns.isNull()) {
        if (!ns.isTextual()) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_ARGUMENTS_INVALID");
        }
        String declaredNs = ns.asText("").trim().toLowerCase(Locale.ROOT);
        if (!declaredNs.isEmpty()) {
          if (!normalizedEnclave.equals(declaredNs)) {
            throw new BridgeException(HttpStatus.FORBIDDEN, "NOESIS_ENCLAVE_MISMATCH");
          }
          if (normalizedEnclave.equals(ns.asText())) {
            return arguments;
          }
        }
      }
      ObjectNode copy = ((ObjectNode) arguments).deepCopy();
      copy.put("namespace", normalizedEnclave);
      return copy;
    }
    if ("start_intake_mode".equals(tool)) {
      enforceArrayLimit(arguments, "references", "references_json",
          MAX_REFERENCES, "NOESIS_REFERENCES_LIMIT_EXCEEDED");
      enforceArrayLimit(arguments, "workspace_links", "workspace_links_json",
          MAX_WORKSPACE_LINKS, "NOESIS_WORKSPACE_LINKS_LIMIT_EXCEEDED");
      enforceArrayLimit(arguments, "plugin_links", "plugin_links_json",
          MAX_PLUGIN_LINKS, "NOESIS_PLUGIN_LINKS_LIMIT_EXCEEDED");
      JsonNode ns = arguments.get("namespace");
      if (ns == null || ns.isNull() || (ns.isTextual() && ns.asText("").isBlank())) {
        ObjectNode copy = ((ObjectNode) arguments).deepCopy();
        copy.put("namespace", DEFAULT_NAMESPACE);
        return copy;
      }
      return arguments;
    }
    if ("command_intake_mode".equals(tool)) {
      JsonNode expected = arguments.get("expected_revision");
      if (expected != null && !expected.isNull()) {
        if (!expected.isIntegralNumber() || !expected.canConvertToInt() || expected.asInt() < 1) {
          throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_EXPECTED_REVISION_INVALID");
        }
      }
    }
    return arguments;
  }

  private static void enforceArrayLimit(
      JsonNode arguments, String field, String jsonField, int maxItems, String errorCode) {
    JsonNode node = arguments.get(field);
    if (node == null || node.isNull()) {
      node = arguments.get(jsonField);
    }
    if (node == null || node.isNull()) return;
    if (!node.isArray()) {
      throw new BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_ARGUMENTS_INVALID");
    }
    if (node.size() > maxItems) {
      throw new BridgeException(HttpStatus.BAD_REQUEST, errorCode);
    }
  }

  private static void throwIfLedgerError(JsonNode parsed) {
    if (parsed == null || !parsed.isObject()) return;
    JsonNode err = parsed.path("error");
    String code = err.isTextual() ? err.asText("") : err.path("code").asText("");
    String msg = err.path("message").asText("");
    throwIfLedgerErrorText(code + " " + msg);
  }

  private static void throwIfLedgerErrorText(String text) {
    if (text == null || text.isBlank()) return;
    if (text.contains("idempotency_conflict")) {
      throw new BridgeException(HttpStatus.CONFLICT, "idempotency_conflict");
    }
    if (text.contains("revision_conflict")) {
      throw new BridgeException(HttpStatus.CONFLICT, "revision_conflict");
    }
    if (text.contains("budget_cap_exceeded")) {
      throw new BridgeException(HttpStatus.UNPROCESSABLE_ENTITY, "budget_cap_exceeded");
    }
    if (text.contains("unauthorized") || text.contains("403 forbidden")) {
      throw new BridgeException(HttpStatus.FORBIDDEN, "unauthorized");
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
