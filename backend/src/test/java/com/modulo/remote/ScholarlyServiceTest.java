package com.modulo.remote;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.modulo.security.AuthenticatedUserService;
import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class ScholarlyServiceTest {
  private HttpServer server;
  private ScholarlyService service;
  private final List<String> requests = new ArrayList<>();
  private final Map<String, String> stored = new HashMap<>();

  private static final String WORK = """
      {"id":"https://openalex.org/W100","doi":"https://doi.org/10.1000/heat","display_name":"Urban heat islands","publication_year":2020,
       "type":"article","authorships":[{"author":{"display_name":"Ada Smith"}},{"author":{"display_name":"Bo Lee"}}],
       "primary_location":{"landing_page_url":"https://j.example/heat","source":{"display_name":"Journal of Heat","type":"journal"}},
       "best_oa_location":{"pdf_url":"https://j.example/heat.pdf"},"abstract_inverted_index":{"Cities":[0],"are":[1],"warmer":[2]},
       "is_retracted":false,"cited_by_count":42,"referenced_works":["https://openalex.org/W1","https://openalex.org/W2"]}""";
  private static final String PREPRINT = """
      {"id":"https://openalex.org/W200","doi":"https://doi.org/10.1000/published","display_name":"Trees cool streets","publication_year":2021,
       "type":"article","authorships":[],"primary_location":{"source":{"display_name":"Nature Cities","type":"journal"}},"is_retracted":true,"referenced_works":[]}""";

  @BeforeEach
  void start() throws Exception {
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", exchange -> {
      String uri = exchange.getRequestURI().toString();
      requests.add(uri);
      String body;
      int status = 200;
      if (uri.startsWith("/alex/works/doi:10.1000/heat") || uri.startsWith("/alex/works/W100")) body = uri.contains("select=referenced_works") ? WORK : WORK;
      else if (uri.startsWith("/alex/works/doi:10.48550/arxiv.2101.00001")) body = PREPRINT;
      else if (uri.startsWith("/alex/works?") && uri.contains("openalex_id")) body = "{\"meta\":{\"count\":2},\"results\":[" + WORK.replace("W100", "W1") + "," + PREPRINT.replace("W200", "W2") + "]}";
      else if (uri.startsWith("/alex/works?") && uri.contains("cites")) body = "{\"meta\":{\"count\":1},\"results\":[" + PREPRINT + "]}";
      else if (uri.startsWith("/alex/works?") && uri.contains("search=")) body = "{\"meta\":{\"count\":321},\"results\":[" + WORK + "]}";
      else if (uri.startsWith("/alex/works/doi:10.2000/onlycrossref")) { status = 404; body = "{}"; }
      else if (uri.startsWith("/crossref/works/10.2000/onlycrossref")) body = """
          {"message":{"DOI":"10.2000/OnlyCrossref","title":["Crossref only"],"author":[{"given":"Cy","family":"Ross"}],"issued":{"date-parts":[[2019,5]]},
           "container-title":["Proc. X"],"type":"posted-content","relation":{"is-preprint-of":[{"id":"10.2000/final"}]}}}""";
      else if (uri.startsWith("/crossref/works?")) body = uri.contains("10.1000%2Fheat") ? """
          {"message":{"items":[{"DOI":"10.1000/notice","update-to":[{"DOI":"10.1000/heat","type":"retraction","updated":{"date-parts":[[2024,3,1]]}}]}]}}"""
          : "{\"message\":{\"items\":[]}}";
      else { status = 404; body = "{}"; }
      byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(status, bytes.length);
      exchange.getResponseBody().write(bytes);
      exchange.close();
    });
    server.start();
    String base = "http://127.0.0.1:" + server.getAddress().getPort();
    RemoteCredentialStore credentials = new RemoteCredentialStore(mock(JdbcTemplate.class), mock(AuthenticatedUserService.class),
        Base64.getEncoder().encodeToString(new byte[32])) {
      @Override
      public Map<String, String> current() {
        return stored;
      }
    };
    service = new ScholarlyService(new SafeHttpFetcher(true), credentials, base + "/alex", base + "/crossref");
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  @Test
  void recognisesIdentifiers() {
    assertThat(ScholarlyService.identify("https://doi.org/10.1000/Heat.")).containsEntry("doi", "10.1000/heat");
    assertThat(ScholarlyService.identify("https://www.journal.example/doi/full/10.1000/heat")).containsEntry("doi", "10.1000/heat");
    assertThat(ScholarlyService.identify("https://arxiv.org/abs/2101.00001v2")).containsEntry("doi", "10.48550/arxiv.2101.00001");
    assertThat(ScholarlyService.identify("W12345")).containsEntry("openalex", "W12345");
    assertThat(ScholarlyService.identify("just some words")).isNull();
  }

  @Test
  void resolvesWorksWithFallbackAndPublishedVersions() {
    Map<String, Object> work = service.work("10.1000/heat");
    assertThat(work).containsEntry("title", "Urban heat islands").containsEntry("year", 2020).containsEntry("venue", "Journal of Heat")
        .containsEntry("abstract", "Cities are warmer").containsEntry("citedByCount", 42).containsEntry("referencesCount", 2);
    assertThat(work.get("authors")).isEqualTo(List.of("Ada Smith", "Bo Lee"));
    assertThat(service.work("arXiv:2101.00001")).containsEntry("publishedDoi", "10.1000/published");
    Map<String, Object> crossrefOnly = service.work("10.2000/onlycrossref");
    assertThat(crossrefOnly).containsEntry("source", "Crossref").containsEntry("year", 2019).containsEntry("publishedDoi", "10.2000/final");
    assertThatThrownBy(() -> service.work("nothing here")).isInstanceOf(ResponseStatusException.class).hasMessageContaining("IDENTIFIER_NOT_RECOGNIZED");
  }

  @Test
  void followsReferencesCitationsAndSearches() {
    assertThat(service.references("10.1000/heat")).containsEntry("count", 2);
    assertThat(requests).anyMatch(uri -> uri.contains("filter=openalex_id%3AW1%7CW2"));
    assertThat(service.citing("10.1000/heat", 1, "2026-01-01")).containsEntry("count", 1);
    assertThat(requests).anyMatch(uri -> uri.contains("cites%3AW100%2Cfrom_publication_date%3A2026-01-01"));
    stored.put("openalexKey", "k1");
    assertThat(service.search("urban heat", 2015, 2024, "review", 2)).containsEntry("count", 321).containsEntry("page", 2);
    assertThat(requests.get(requests.size() - 1)).contains("api_key=k1").contains("type%3Areview").contains("search=urban+heat");
  }

  @Test
  void checksIntegrity() {
    List<Map<String, Object>> results = service.check(List.of("10.1000/heat", "arXiv:2101.00001", "not a doi"));
    assertThat(results.get(0)).containsEntry("retracted", true);
    assertThat(results.get(0).get("notices").toString()).contains("retraction").contains("2024-03");
    assertThat(results.get(1)).containsEntry("retracted", true).containsEntry("publishedDoi", "10.1000/published");
    assertThat(results.get(2)).containsEntry("error", "IDENTIFIER_NOT_RECOGNIZED");
    assertThatThrownBy(() -> service.check(java.util.Collections.nCopies(26, "10.1/x"))).isInstanceOf(ResponseStatusException.class);
  }
}
