package com.modulo.config;

import jakarta.servlet.DispatcherType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimNames;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.JwtTypeValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.SupplierJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.access.BearerTokenAccessDeniedHandler;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

/**
 * The backend's only Spring Security configuration.
 *
 * <p>Every client (web, Electron, Android) signs in with the configured provider through OIDC
 * authorization code + PKCE in the browser/app and calls the API with
 * {@code Authorization: Bearer <access token>}. The backend is therefore a stateless
 * OAuth2 resource server: one filter chain, no HTTP session, no login pages. It behaves
 * the same in every profile; environment differences are properties:</p>
 * <ul>
 *   <li>{@code modulo.security.oidc.jwk-set-uri}: where to fetch signing keys
 *       (an address reachable from the backend);</li>
 *   <li>{@code modulo.security.oidc.issuer-uri}: the {@code iss} tokens must carry,
 *       falling back to {@code spring.security.oauth2.resourceserver.jwt.issuer-uri};</li>
 *   <li>{@code modulo.security.oidc.audience}: the {@code aud} tokens must contain, so a
 *       token issued for another application of the same provider is refused.</li>
 * </ul>
 * <p>With neither a JWK set nor an issuer configured, every bearer token is rejected
 * (fail closed) and only the public routes answer.</p>
 *
 * <p>Method security ({@code @PreAuthorize}) is enabled here for every profile.</p>
 *
 * <p>Written against the Spring Security 6 API: {@code authorizeHttpRequests} with
 * {@link PathPatternRequestMatcher}s and {@code @EnableMethodSecurity}. Security 6
 * authorizes every dispatch, not only the first; forwards, async re-dispatches and
 * error dispatches of an already authorized request are let through, as Security 5
 * did (it authorized once per request).</p>
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    private static final Logger logger = LoggerFactory.getLogger(SecurityConfig.class);

    private static final String TAXII_ROUTES = "/api/taxii2/**";

    /** Routes that answer without a token. Everything else needs a valid bearer token. */
    static final String[] PUBLIC_ROUTES = {
        // Liveness/readiness and actuator. Restrict actuator at the network level
        // (it runs on the separate management port in every shipped profile).
        "/api/health", "/api/health/**", "/api/simple-health", "/api/simple-health/**",
        "/actuator/**", "/api/actuator/**",
        // STOMP authenticates CONNECT itself (OwnedSocketInterceptor).
        "/ws", "/ws/**",
        // Public share links validate their stored grant; plugin-state callbacks carry
        // their own signed token; /api/public holds the Gmail OAuth callback.
        "/api/s/**", "/api/plugin-state/callback/**", "/api/public/**",
        // TAXII partners authenticate with a collection token checked by TaxiiController.
        TAXII_ROUTES,
        // API documentation.
        "/api-docs", "/api-docs/**", "/swagger-ui", "/swagger-ui/**", "/swagger-ui.html",
        "/error"
    };

    /**
     * Public routes as path-pattern matchers. They match the path inside the servlet
     * context (the same part {@code antMatchers} matched), whichever servlet serves it.
     */
    static RequestMatcher[] publicRoutes() {
        PathPatternRequestMatcher.Builder paths = PathPatternRequestMatcher.withDefaults();
        RequestMatcher[] matchers = new RequestMatcher[PUBLIC_ROUTES.length];
        for (int i = 0; i < PUBLIC_ROUTES.length; i++) {
            matchers[i] = paths.matcher(PUBLIC_ROUTES[i]);
        }
        return matchers;
    }

    @Value("${modulo.security.oidc.jwk-set-uri:}")
    private String jwkSetUri;

    @Value("${modulo.security.oidc.issuer-uri:}")
    private String oidcIssuerUri;

    /** What a token must be issued for. One provider signs tokens for several applications. */
    @Value("${modulo.security.oidc.audience:modulo-api}")
    private String audience;

    @Value("${spring.security.oauth2.resourceserver.jwt.issuer-uri:}")
    private String springIssuerUri;

    /** Runs before everything that may open a database connection, the security chain included. */
    @Bean
    public org.springframework.boot.web.servlet.FilterRegistrationBean<com.modulo.security.DatabaseOwnerFilter> databaseOwnerFilter() {
        var registration = new org.springframework.boot.web.servlet.FilterRegistrationBean<>(
            new com.modulo.security.DatabaseOwnerFilter(publicRoutes()));
        registration.setOrder(org.springframework.core.Ordered.HIGHEST_PRECEDENCE + 5);
        registration.setDispatcherTypes(java.util.EnumSet.allOf(DispatcherType.class));
        return registration;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http, JwtDecoder jwtDecoder) throws Exception {
        http
            .authorizeHttpRequests(authz -> authz
                .dispatcherTypeMatchers(DispatcherType.FORWARD, DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
                .requestMatchers(publicRoutes()).permitAll()
                .anyRequest().authenticated())
            .oauth2ResourceServer(oauth2 -> oauth2
                .bearerTokenResolver(bearerTokenResolver())
                .jwt(jwt -> jwt
                    .decoder(jwtDecoder)
                    .jwtAuthenticationConverter(jwtAuthenticationConverter())))
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            // CSRF protection is off on purpose. It defends against a browser attaching
            // ambient credentials (cookies) to a forged cross-site request. This chain
            // keeps no session and reads credentials only from the Authorization header,
            // which a browser never adds on its own, so there is nothing to forge. If a
            // cookie-based login is ever added, it needs its own chain with CSRF enabled.
            .csrf(csrf -> csrf.disable())
            .cors(Customizer.withDefaults())
            .headers(headers -> headers
                .referrerPolicy(referrer -> referrer
                    .policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN)))
            .exceptionHandling(ex -> ex
                // 401 with WWW-Authenticate: Bearer for missing or invalid tokens
                // (never a redirect to a login page); 403 for insufficient roles.
                .authenticationEntryPoint(new BearerTokenAuthenticationEntryPoint())
                .accessDeniedHandler(new BearerTokenAccessDeniedHandler()));
        return http.build();
    }

    /**
     * Reads the access token from the Authorization header, except on TAXII routes: a
     * bearer token there is a partner's collection token, not a JWT. Without this exception
     * the resource-server filter rejects it before the public-route rule applies.
     */
    private static BearerTokenResolver bearerTokenResolver() {
        RequestMatcher taxii = PathPatternRequestMatcher.withDefaults().matcher(TAXII_ROUTES);
        DefaultBearerTokenResolver standard = new DefaultBearerTokenResolver();
        return request -> taxii.matches(request) ? null : standard.resolve(request);
    }

    /**
     * Validates access tokens of the configured OpenID Connect provider: signature, expiry,
     * issuer and audience. Keys are fetched lazily, so the application starts when the
     * provider is unreachable.
     */
    @Bean
    public JwtDecoder jwtDecoder() {
        String issuer = trustedIssuer();
        if (!jwkSetUri.isBlank()) {
            NimbusJwtDecoder decoder = NimbusJwtDecoder.withJwkSetUri(jwkSetUri.trim())
                .validateType(false).build(); // tokenValidator checks the type
            decoder.setJwtValidator(tokenValidator(issuer, audience));
            return decoder;
        }
        if (!issuer.isBlank()) {
            // Discover the JWK set from the issuer on first use.
            return new SupplierJwtDecoder(() -> {
                NimbusJwtDecoder decoder = NimbusJwtDecoder.withIssuerLocation(issuer).validateType(false).build();
                decoder.setJwtValidator(tokenValidator(issuer, audience));
                return decoder;
            });
        }
        logger.warn("No modulo.security.oidc.jwk-set-uri or issuer configured: all bearer tokens are rejected");
        return token -> {
            throw new BadJwtException("No trusted token issuer is configured");
        };
    }

    /**
     * Type ({@code JWT}, or {@code at+jwt} from RFC 9068) and expiry always; the issuer when
     * one is configured; the audience unless it is set to nothing.
     */
    static OAuth2TokenValidator<Jwt> tokenValidator(String issuer, String audience) {
        JwtTypeValidator type = new JwtTypeValidator(List.of("JWT", "at+jwt"));
        type.setAllowEmpty(true);
        List<OAuth2TokenValidator<Jwt>> validators = new ArrayList<>(List.of(type, new JwtTimestampValidator()));
        if (!issuer.isBlank()) {
            validators.add(new JwtIssuerValidator(issuer));
        }
        if (audience != null && !audience.isBlank()) {
            String expected = audience.trim();
            validators.add(new JwtClaimValidator<List<String>>(JwtClaimNames.AUD,
                aud -> aud != null && aud.contains(expected)));
        }
        return new DelegatingOAuth2TokenValidator<>(validators);
    }

    private String trustedIssuer() {
        if (oidcIssuerUri != null && !oidcIssuerUri.isBlank()) {
            return oidcIssuerUri.trim();
        }
        return springIssuerUri == null ? "" : springIssuerUri.trim();
    }

    /**
     * Maps the provider's groups to authorities. Groups are lower case ("admin");
     * {@code @PreAuthorize} checks use upper case ({@code hasRole('ADMIN')}), so each group
     * becomes {@code ROLE_<UPPER>}.
     */
    static Converter<Jwt, ? extends AbstractAuthenticationToken> jwtAuthenticationConverter() {
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(SecurityConfig::groupRoles);
        return converter;
    }

    static Collection<GrantedAuthority> groupRoles(Jwt jwt) {
        Object groups = jwt.getClaim("groups");
        if (!(groups instanceof List)) {
            return Collections.emptyList();
        }
        return ((List<?>) groups).stream()
            .map(Object::toString)
            .map(role -> new SimpleGrantedAuthority("ROLE_" + role.toUpperCase(Locale.ROOT)))
            .collect(Collectors.toList());
    }
}
