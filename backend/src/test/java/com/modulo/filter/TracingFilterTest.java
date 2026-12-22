package com.modulo.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.modulo.observability.RecordedSpans;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.sdk.trace.data.SpanData;
import jakarta.servlet.FilterChain;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.HandlerMapping;

class TracingFilterTest {
  private static final String TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
  private static final String CALLER = "00f067aa0ba902b7";
  private static final String PARENT = "00-" + TRACE + "-" + CALLER + "-01";

  private final RecordedSpans recorded = new RecordedSpans();
  private final TracingFilter filter = new TracingFilter(recorded.telemetry);
  private final MockHttpServletResponse response = new MockHttpServletResponse();

  private static MockHttpServletRequest request(String... parents) {
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/notes/private-id");
    request.setQueryString("q=private-search");
    request.addHeader("Authorization", "Bearer private-token");
    request.addHeader("User-Agent", "private-agent");
    request.addHeader("X-Forwarded-For", "192.0.2.7");
    for (String parent : parents) request.addHeader("traceparent", parent);
    return request;
  }

  @Test
  void continuesTheCallersTraceAndIsCurrentWhileTheRequestRuns() throws Exception {
    MockHttpServletRequest request = request(PARENT);
    AtomicReference<String> inside = new AtomicReference<>();
    FilterChain chain = (req, res) -> {
      inside.set(Span.current().getSpanContext().getSpanId());
      req.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/notes/{id}");
      response.setStatus(404);
    };
    filter.doFilter(request, response, chain);

    assertThat(recorded.spans).hasSize(1);
    SpanData span = recorded.spans.get(0);
    assertThat(span.getName()).isEqualTo("GET /api/notes/{id}");
    assertThat(span.getKind()).isEqualTo(SpanKind.SERVER);
    assertThat(span.getTraceId()).isEqualTo(TRACE).isEqualTo(response.getHeader("X-Trace-ID"));
    assertThat(span.getParentSpanId()).isEqualTo(CALLER);
    assertThat(span.getSpanId()).isEqualTo(inside.get());
    assertThat(span.getAttributes().asMap()).hasSize(3);
    assertThat(span.toString()).contains("404").doesNotContain("private", "192.0.2.7");
  }

  @ParameterizedTest
  @ValueSource(strings = {"garbage", "", "00-" + TRACE + "-" + CALLER, "ff-" + TRACE + "-" + CALLER + "-01",
      "00-00000000000000000000000000000000-" + CALLER + "-01", PARENT + "-more"})
  void anInvalidHeaderStartsANewTrace(String header) throws Exception {
    filter.doFilter(request(header), response, (req, res) -> {});
    filter.doFilter(request("x".repeat(100_000)), response, (req, res) -> {});
    filter.doFilter(request(PARENT, PARENT), response, (req, res) -> {});
    assertThat(recorded.spans).hasSize(3).allSatisfy(span -> {
      assertThat(span.getTraceId()).isNotEqualTo(TRACE);
      assertThat(span.getParentSpanContext().isValid()).isFalse();
      assertThat(span.getName()).isEqualTo("GET {unmatched}");
    });
  }

  @Test
  void aFailureEndsTheSpanAndAStreamEndsItWhenItIsOver() throws Exception {
    assertThatThrownBy(() -> filter.doFilter(request(), response, (req, res) -> {
      throw new IllegalStateException("private message");
    })).isInstanceOf(IllegalStateException.class);
    assertThat(recorded.spans).hasSize(1);
    assertThat(recorded.spans.get(0).getStatus().getStatusCode()).isEqualTo(StatusCode.ERROR);
    assertThat(recorded.spans.get(0).toString()).doesNotContain("private");

    MockHttpServletRequest streaming = request();
    streaming.setAsyncSupported(true);
    filter.doFilter(streaming, response, (req, res) -> req.startAsync(req, res));
    assertThat(recorded.spans).hasSize(1);
    streaming.getAsyncContext().complete();
    assertThat(recorded.spans).hasSize(2);
  }
}
