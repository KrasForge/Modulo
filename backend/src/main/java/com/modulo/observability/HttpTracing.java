package com.modulo.observability;

import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.Scope;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

/**
 * Sends a request to another service of the suite (Praxis, Noesis) inside a client span and with the
 * W3C {@code traceparent} header. Not for third parties: trace IDs are none of their business.
 *
 * <p>Static, because the clients build their own {@link HttpClient}. Until
 * {@link com.modulo.config.OpenTelemetryConfig} has set the SDK, requests go out as they are.
 *
 * <p>A span holds the method, the peer and the status code. Never the path, the query, a header or
 * a body.
 */
public final class HttpTracing {

  private static volatile OpenTelemetry telemetry = OpenTelemetry.noop();

  private HttpTracing() {}

  public static void use(OpenTelemetry openTelemetry) {
    telemetry = openTelemetry;
  }

  public static <T> HttpResponse<T> send(HttpClient http, HttpRequest request, HttpResponse.BodyHandler<T> handler)
      throws IOException, InterruptedException {
    OpenTelemetry otel = telemetry;
    URI uri = request.uri();
    Span span = otel.getTracer("modulo-backend").spanBuilder(request.method()).setSpanKind(SpanKind.CLIENT)
        .setAttribute("http.request.method", request.method())
        .setAttribute("server.address", String.valueOf(uri.getHost()))
        .setAttribute("server.port", uri.getPort() > 0 ? uri.getPort() : "https".equals(uri.getScheme()) ? 443 : 80)
        .startSpan();
    try (Scope ignored = span.makeCurrent()) {
      HttpRequest.Builder traced = HttpRequest.newBuilder(request, (name, value) -> true);
      otel.getPropagators().getTextMapPropagator().inject(Context.current(), traced, HttpRequest.Builder::setHeader);
      HttpResponse<T> response = http.send(traced.build(), handler);
      span.setAttribute("http.response.status_code", response.statusCode());
      if (response.statusCode() >= 400) span.setStatus(StatusCode.ERROR);
      return response;
    } catch (IOException | InterruptedException | RuntimeException error) {
      span.setStatus(StatusCode.ERROR, error.getClass().getSimpleName());
      throw error;
    } finally {
      span.end();
    }
  }
}
