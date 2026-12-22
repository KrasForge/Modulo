package com.modulo.filter;

import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.Scope;
import io.opentelemetry.context.propagation.TextMapGetter;
import jakarta.servlet.AsyncEvent;
import jakarta.servlet.AsyncListener;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.Set;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerMapping;

/**
 * One server span per request, a child of the caller's when it sent a valid W3C {@code traceparent};
 * otherwise a new trace starts. Runs before Spring Security, so refused requests are traced too.
 *
 * <p>The span holds the method, the route pattern and the status code. Never the path as it was sent,
 * the query, a header or an address: they carry identifiers, search terms and personal data.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class TracingFilter implements Filter {

    private static final Set<String> METHODS =
            Set.of("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS");

    private static final TextMapGetter<HttpServletRequest> HEADERS = new TextMapGetter<>() {
        @Override
        public Iterable<String> keys(HttpServletRequest request) {
            return Collections.list(request.getHeaderNames());
        }

        @Override
        public String get(HttpServletRequest request, String name) {
            Enumeration<String> values = request == null ? null : request.getHeaders(name);
            if (values == null || !values.hasMoreElements()) return null;
            String value = values.nextElement();
            // Two parents are no parent, and tracestate is not used here.
            return values.hasMoreElements() ? null : value;
        }
    };

    private final OpenTelemetry telemetry;

    public TracingFilter(OpenTelemetry telemetry) {
        this.telemetry = telemetry;
    }

    @Override
    public void doFilter(ServletRequest servletRequest, ServletResponse servletResponse, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) servletRequest;
        HttpServletResponse response = (HttpServletResponse) servletResponse;

        String requestId = request.getHeader("X-Request-ID");
        if (requestId == null || requestId.isEmpty()) {
            requestId = UUID.randomUUID().toString();
        }
        response.setHeader("X-Request-ID", requestId);

        String method = METHODS.contains(request.getMethod()) ? request.getMethod() : "_OTHER";
        Context parent = telemetry.getPropagators().getTextMapPropagator().extract(Context.root(), request, HEADERS);
        Span span = telemetry.getTracer("modulo-backend").spanBuilder(method).setParent(parent)
                .setSpanKind(SpanKind.SERVER).setAttribute("http.request.method", method).startSpan();
        SpanContext context = span.getSpanContext();
        boolean finished = false;
        try (Scope ignored = parent.with(span).makeCurrent()) {
            MDC.put("traceId", context.getTraceId());
            MDC.put("spanId", context.getSpanId());
            MDC.put("requestId", requestId);
            // For client-side correlation.
            response.setHeader("X-Trace-ID", context.getTraceId());
            response.setHeader("X-Span-ID", context.getSpanId());

            chain.doFilter(request, response);

            if (request.isAsyncStarted()) {
                request.getAsyncContext().addListener(new EndSpan(span, request, response, method));
            } else {
                finish(span, request, response, method);
            }
            finished = true;
        } finally {
            if (!finished) {
                span.setStatus(StatusCode.ERROR);
                span.end();
            }
            MDC.remove("traceId");
            MDC.remove("spanId");
            MDC.remove("requestId");
        }
    }

    private static void finish(Span span, HttpServletRequest request, HttpServletResponse response, String method) {
        Object pattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        String route = pattern == null ? "{unmatched}" : pattern.toString();
        span.updateName(method + " " + route);
        span.setAttribute("http.route", route);
        span.setAttribute("http.response.status_code", response.getStatus());
        if (response.getStatus() >= 500) span.setStatus(StatusCode.ERROR);
        span.end();
    }

    /** Streams and deferred results end long after the filter chain has returned. */
    private record EndSpan(Span span, HttpServletRequest request, HttpServletResponse response, String method)
            implements AsyncListener {
        @Override
        public void onComplete(AsyncEvent event) {
            finish(span, request, response, method);
        }

        @Override
        public void onTimeout(AsyncEvent event) {
            span.setStatus(StatusCode.ERROR);
        }

        @Override
        public void onError(AsyncEvent event) {
            span.setStatus(StatusCode.ERROR);
        }

        @Override
        public void onStartAsync(AsyncEvent event) {
            event.getAsyncContext().addListener(this);
        }
    }
}
