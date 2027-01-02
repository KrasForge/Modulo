package com.modulo.observability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpServer;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.context.Scope;
import io.opentelemetry.sdk.trace.data.SpanData;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class HttpTracingTest {
  private final RecordedSpans recorded = new RecordedSpans();
  private final List<Headers> received = new CopyOnWriteArrayList<>();
  private final List<String> bodies = new CopyOnWriteArrayList<>();
  private final HttpClient http = HttpClient.newHttpClient();
  private HttpServer server;

  @BeforeEach
  void start() throws IOException {
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", exchange -> {
      received.add(exchange.getRequestHeaders());
      bodies.add(new String(exchange.getRequestBody().readAllBytes()));
      exchange.sendResponseHeaders(exchange.getRequestURI().getPath().endsWith("bad") ? 503 : 204, -1);
      exchange.close();
    });
    server.start();
    HttpTracing.use(recorded.telemetry);
  }

  @AfterEach
  void stop() {
    HttpTracing.use(OpenTelemetry.noop());
    server.stop(0);
  }

  private HttpRequest request(String path) {
    return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path))
        .header("Authorization", "Bearer private-token").POST(HttpRequest.BodyPublishers.ofString("private body")).build();
  }

  @Test
  void theCallIsAChildOfTheRequestAndTheHeaderNamesTheCall() throws Exception {
    Span parent = recorded.telemetry.getTracer("test").spanBuilder("request").startSpan();
    try (Scope ignored = parent.makeCurrent()) {
      HttpTracing.send(http, request("/private-id?q=private"), HttpResponse.BodyHandlers.discarding());
      HttpTracing.send(http, request("/bad"), HttpResponse.BodyHandlers.discarding());
    }
    SpanData good = recorded.spans.get(0);
    assertThat(good.getKind()).isEqualTo(SpanKind.CLIENT);
    assertThat(good.getParentSpanId()).isEqualTo(parent.getSpanContext().getSpanId());
    assertThat(received.get(0).getFirst("traceparent"))
        .isEqualTo("00-" + parent.getSpanContext().getTraceId() + "-" + good.getSpanId() + "-" + parent.getSpanContext().getTraceFlags().asHex());
    assertThat(received.get(0).getFirst("Authorization")).isEqualTo("Bearer private-token");
    assertThat(bodies.get(0)).isEqualTo("private body");
    assertThat(good.toString()).doesNotContain("private");
    assertThat(recorded.spans.get(1).getStatus().getStatusCode()).isEqualTo(StatusCode.ERROR);
  }

  @Test
  void aServiceThatIsDownKeepsItsExceptionAndWithoutTheSdkNothingIsAdded() throws Exception {
    HttpRequest nowhere = HttpRequest.newBuilder(URI.create("http://127.0.0.1:1/")).build();
    assertThatThrownBy(() -> HttpTracing.send(http, nowhere, HttpResponse.BodyHandlers.discarding()))
        .isInstanceOf(IOException.class);
    assertThat(recorded.spans.get(0).getStatus().getStatusCode()).isEqualTo(StatusCode.ERROR);

    HttpTracing.use(OpenTelemetry.noop());
    HttpTracing.send(http, request("/"), HttpResponse.BodyHandlers.discarding());
    assertThat(received.get(0).containsKey("traceparent")).isFalse();
  }

  @Test
  void aServiceSpanNamesTheErrorTypeAndNeverItsMessage() {
    TracingService tracing = new TracingService(recorded.telemetry.getTracer("test"), recorded.telemetry);
    assertThatThrownBy(() -> tracing.traceFunction("operation", () -> {
      throw new IllegalArgumentException("private note content");
    })).hasMessage("private note content");
    assertThat(recorded.spans.get(0).toString()).contains("IllegalArgumentException").doesNotContain("private");
  }
}
