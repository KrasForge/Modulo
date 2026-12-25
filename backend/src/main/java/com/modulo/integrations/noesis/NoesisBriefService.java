package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.observability.HttpTracing;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;

/**
 * Fetches the daily knowledge brief from a Noesis instance (noesis-kb-v1
 * contract, {@code GET /api/v1/kb/brief}): per-domain news/economics/tech/web3
 * changes plus new research publications, as ready-to-file Markdown with every
 * line cited. Consumed by the {@code action.noesis.brief} blueprint node.
 * Degrades gracefully: an unreachable Noesis yields status "unavailable" with
 * empty content, never an exception — the flow continues.
 */
@Service
public class NoesisBriefService {

    /** Outcome of one brief fetch; {@code status} is ok | unavailable. */
    public record Brief(String status, String title, String markdown, int itemCount) {}

    private static final Logger logger = LoggerFactory.getLogger(NoesisBriefService.class);

    private final String baseUrl;
    private final String apiKey;
    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http;

    public NoesisBriefService(String baseUrl, String apiKey) {
        this(baseUrl, apiKey, "", "", "");
    }

    @Autowired
    public NoesisBriefService(@Value("${noesis.brief.url:http://localhost:8100}") String baseUrl,
                              @Value("${noesis.api-key:}") String apiKey,
                              @Value("${noesis.brief.ca-file:${noesis.tls.ca-file:}}") String caFile,
                              @Value("${noesis.brief.client-cert-file:${noesis.tls.cert-file:}}") String certFile,
                              @Value("${noesis.brief.client-key-file:${noesis.tls.key-file:}}") String keyFile) {
        this(baseUrl, apiKey, new NoesisTls.Settings(caFile, certFile, keyFile));
    }

    public NoesisBriefService(String baseUrl, String apiKey, NoesisTls.Settings tls) {
        String normalized = baseUrl == null ? "" : baseUrl.strip().replaceAll("/+$", "");
        URI endpoint = NoesisTls.validateEndpoint("noesis.brief", normalized);
        this.baseUrl = normalized;
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.http = NoesisTls.configure(
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)),
            "noesis.brief",
            endpoint,
            tls).build();
    }

    /**
     * Fetch the brief. Both parameters are optional: {@code domains} is a
     * comma-separated subset (null/empty = all configured domains), and
     * {@code since} an ISO-8601 UTC floor (null/empty = last 24 hours).
     */
    public Brief fetchBrief(String domains, String since) {
        String title = "Noesis Brief — " + LocalDate.now();
        StringBuilder url = new StringBuilder(baseUrl + "/api/v1/kb/brief");
        String separator = "?";
        if (domains != null && !domains.isBlank()) {
            url.append(separator).append("domains=")
               .append(URLEncoder.encode(domains.trim(), StandardCharsets.UTF_8));
            separator = "&";
        }
        if (since != null && !since.isBlank()) {
            url.append(separator).append("since=")
               .append(URLEncoder.encode(since.trim(), StandardCharsets.UTF_8));
        }

        try {
            HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url.toString()))
                .timeout(Duration.ofSeconds(20))
                .header("Accept", "application/json")
                .GET();
            if (!apiKey.isEmpty()) request.header("Authorization", "Bearer " + apiKey);
            HttpResponse<String> response = HttpTracing.send(http, request.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                logger.warn("Noesis brief returned HTTP {}", response.statusCode());
                return new Brief("unavailable", title, "", 0);
            }
            JsonNode data = mapper.readTree(response.body()).path("data");
            String markdown = data.path("markdown").asText("");
            int kept = data.path("meta").path("kept").asInt(0);
            if (markdown.isBlank()) {
                logger.warn("Noesis brief response had no markdown");
                return new Brief("unavailable", title, "", 0);
            }
            return new Brief("ok", title, markdown, kept);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new Brief("unavailable", title, "", 0);
        } catch (Exception e) {
            logger.warn("Noesis brief fetch failed: {}", e.getMessage());
            return new Brief("unavailable", title, "", 0);
        }
    }
}
