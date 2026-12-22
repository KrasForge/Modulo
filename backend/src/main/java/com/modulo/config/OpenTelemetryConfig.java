package com.modulo.config;

import com.modulo.observability.HttpTracing;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.trace.Tracer;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.propagation.ContextPropagators;
import io.opentelemetry.exporter.otlp.trace.OtlpGrpcSpanExporter;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.resources.Resource;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.SdkTracerProviderBuilder;
import io.opentelemetry.sdk.trace.export.BatchSpanProcessor;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class OpenTelemetryConfig {

    private static final Logger logger = LoggerFactory.getLogger(OpenTelemetryConfig.class);

    // Resource attribute names from the OpenTelemetry semantic conventions.
    private static final AttributeKey<String> SERVICE_NAME = AttributeKey.stringKey("service.name");
    private static final AttributeKey<String> SERVICE_VERSION = AttributeKey.stringKey("service.version");
    private static final AttributeKey<String> DEPLOYMENT_ENVIRONMENT = AttributeKey.stringKey("deployment.environment");

    @Value("${otel.service.name:modulo-backend}")
    private String serviceName;

    @Value("${otel.service.version:1.0.0}")
    private String serviceVersion;

    /** Empty: spans are created and forwarded to other services, but exported nowhere. */
    @Value("${otel.exporter.otlp.endpoint:}")
    private String otlpEndpoint;

    @Value("${otel.traces.exporter:otlp}")
    private String tracesExporter;

    @Bean
    public OpenTelemetry openTelemetry() {
        Resource resource = Resource.getDefault()
                .merge(Resource.create(Attributes.of(
                        SERVICE_NAME, serviceName,
                        SERVICE_VERSION, serviceVersion,
                        DEPLOYMENT_ENVIRONMENT, "development"
                )));

        SdkTracerProviderBuilder tracerProvider = SdkTracerProvider.builder().setResource(resource);
        if (!otlpEndpoint.isBlank()) {
            // Exports on a thread of its own from a bounded queue: a missing collector only loses spans.
            tracerProvider.addSpanProcessor(BatchSpanProcessor.builder(spanExporter())
                    .setMaxExportBatchSize(512)
                    .build());
        }

        // For tests, don't register globally to avoid conflicts
        OpenTelemetry telemetry = OpenTelemetrySdk.builder()
                .setTracerProvider(tracerProvider.build())
                .setPropagators(ContextPropagators.create(W3CTraceContextPropagator.getInstance()))
                .build();
        HttpTracing.use(telemetry);
        return telemetry;
    }

    @Bean
    public Tracer tracer(OpenTelemetry openTelemetry) {
        return openTelemetry.getTracer("modulo-backend");
    }

    private SpanExporter spanExporter() {
        if (!"otlp".equalsIgnoreCase(tracesExporter)) {
            // The Jaeger gRPC exporter was removed from OpenTelemetry Java (1.35).
            // Jaeger ingests OTLP natively, so every value exports over OTLP.
            logger.warn("otel.traces.exporter={} is not supported; exporting over OTLP to {}",
                    tracesExporter, otlpEndpoint);
        }
        return OtlpGrpcSpanExporter.builder()
                .setEndpoint(otlpEndpoint)
                .build();
    }
}
