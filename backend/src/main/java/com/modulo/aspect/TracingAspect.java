package com.modulo.aspect;

import com.modulo.observability.TracingService;
import io.opentelemetry.api.trace.SpanKind;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.stereotype.Component;

import java.util.HashMap;
import java.util.Map;

@Aspect
@Component
@RequiredArgsConstructor
@Slf4j
public class TracingAspect {

    private final TracingService tracingService;

    @Around("@annotation(traced)")
    public Object traceMethod(ProceedingJoinPoint joinPoint, Traced traced) throws Throwable {
        String className = joinPoint.getTarget().getClass().getSimpleName();
        String methodName = joinPoint.getSignature().getName();
        String operationName = traced.value().isEmpty() ? 
            className + "." + methodName : traced.value();

        Map<String, String> attributes = new HashMap<>();
        attributes.put("component", "service");
        attributes.put("class", className);
        attributes.put("method", methodName);

        // No argument values: they are note content, search terms and tokens.
        return tracingService.traceFunction(operationName, SpanKind.INTERNAL, attributes, () -> {
            try {
                return joinPoint.proceed();
            } catch (RuntimeException | Error unchecked) {
                // Rethrow as is: wrapping would turn a ResponseStatusException (401/403/404)
                // into a generic 500.
                throw unchecked;
            } catch (Throwable throwable) {
                throw new RuntimeException(throwable);
            }
        });
    }

    @Around("@within(org.springframework.stereotype.Service) && " +
            "!@annotation(com.modulo.aspect.NoTrace) && " +
            "!target(com.modulo.observability.TracingService) && " +
            "!target(com.modulo.observability.ObservabilityService) && " +
            "execution(public * *(..))")
    public Object traceServiceMethods(ProceedingJoinPoint joinPoint) throws Throwable {
        String className = joinPoint.getTarget().getClass().getSimpleName();
        String methodName = joinPoint.getSignature().getName();
        String operationName = className + "." + methodName;

        Map<String, String> attributes = new HashMap<>();
        attributes.put("component", "service");
        attributes.put("class", className);
        attributes.put("method", methodName);

        return tracingService.traceFunction(operationName, SpanKind.INTERNAL, attributes, () -> {
            try {
                return joinPoint.proceed();
            } catch (RuntimeException | Error unchecked) {
                // Rethrow as is: wrapping would turn a ResponseStatusException (401/403/404)
                // into a generic 500.
                throw unchecked;
            } catch (Throwable throwable) {
                throw new RuntimeException(throwable);
            }
        });
    }

    @Around("@within(org.springframework.stereotype.Repository) && " +
            "!@annotation(com.modulo.aspect.NoTrace) && " +
            "execution(public * *(..))")
    public Object traceRepositoryMethods(ProceedingJoinPoint joinPoint) throws Throwable {
        String className = joinPoint.getTarget().getClass().getSimpleName();
        String methodName = joinPoint.getSignature().getName();
        String operationName = "db." + className + "." + methodName;

        Map<String, String> attributes = new HashMap<>();
        attributes.put("component", "database");
        attributes.put("db.operation", methodName);
        attributes.put("class", className);

        return tracingService.traceFunction(operationName, SpanKind.CLIENT, attributes, () -> {
            try {
                return joinPoint.proceed();
            } catch (RuntimeException | Error unchecked) {
                // Rethrow as is: wrapping would turn a ResponseStatusException (401/403/404)
                // into a generic 500.
                throw unchecked;
            } catch (Throwable throwable) {
                throw new RuntimeException(throwable);
            }
        });
    }
}
