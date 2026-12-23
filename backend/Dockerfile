# syntax=docker/dockerfile:1
# Java bytecode is architecture independent; build once on the native builder.
FROM --platform=$BUILDPLATFORM maven:3.9.9-eclipse-temurin-21@sha256:3a4ab3276a087bf276f79cae96b1af04f53731bec53fb2e651aca79e4b10211e AS build
WORKDIR /workspace/app

# Copy pom.xml first for better layer caching
COPY pom.xml .

# Download dependencies using Maven (use parallel downloads and offline mode)
RUN mvn dependency:go-offline -T 2C --batch-mode --quiet

# Copy source code
COPY src src

# Build application with optimizations (parallel build, skip tests, quiet mode)
RUN mvn clean install -DskipTests -T 2C --batch-mode --quiet

# Runtime stage - Multi-arch with enhanced security (Java 21)
FROM eclipse-temurin:21-jre-jammy@sha256:c49679030e6d840bd2ec87f6f0fe4bef44f788db4b80128c2b09f71563aa1a7f

# Temurin includes curl and CA certificates; fail if the base contract changes.
RUN command -v curl

# Local document extraction used by Document Inbox and attachment text review, and the sandbox of JAR plugins.
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr bubblewrap && rm -rf /var/lib/apt/lists/*

# Create non-root user with specific UID/GID for consistency across platforms
RUN groupadd -r -g 1001 springuser && \
    useradd -r -g springuser -u 1001 -m -d /home/springuser -s /bin/bash springuser

# Set working directory
WORKDIR /home/springuser

# Create necessary directories with proper permissions
RUN mkdir -p /home/springuser/app /home/springuser/uploads /tmp/spring-boot && \
    chown -R springuser:springuser /home/springuser /tmp/spring-boot

# Copy application from build stage with proper ownership
COPY --from=build --chown=springuser:springuser /workspace/app/target/*.jar /home/springuser/app/app.jar

# Switch to non-root user early
USER springuser

# Set up volume for temporary files
VOLUME ["/tmp"]

# Expose port
EXPOSE 8080

# Add healthcheck
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:8080/api/health || exit 1

# Set JVM options for better container performance
ENV JAVA_OPTS="-XX:+UseContainerSupport -XX:MaxRAMPercentage=70.0 -XX:+UseG1GC -Djava.security.egd=file:/dev/./urandom"

ENV SPRING_PROFILES_ACTIVE=docker
ENV SERVER_SERVLET_CONTEXT_PATH=/

# Run the application
ENTRYPOINT ["sh", "-c", "java $JAVA_OPTS -jar /home/springuser/app/app.jar"]