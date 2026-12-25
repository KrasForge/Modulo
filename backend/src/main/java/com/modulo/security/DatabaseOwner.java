package com.modulo.security;

import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/**
 * Whom the row policies of V38 see behind the current thread: the principal of an authenticated
 * HTTP request, or the backend itself. {@link DatabaseOwnerFilter} marks request threads.
 */
public final class DatabaseOwner {
  /** The backend's own work: workers, migrations and routes that check a stored token themselves. */
  public static final String SYSTEM = "*";
  /** Matches no row. */
  static final String NOBODY = "-";

  private static final ThreadLocal<Boolean> REQUEST = new ThreadLocal<>();
  private static final ThreadLocal<Integer> SYSTEM_DEPTH = ThreadLocal.withInitial(() -> 0);

  private DatabaseOwner() {}

  static boolean enterRequest() {
    boolean outermost = REQUEST.get() == null;
    REQUEST.set(true);
    return outermost;
  }

  static void leaveRequest() {
    REQUEST.remove();
  }

  /**
   * Runs a privileged backend operation (such as first-request JIT user provisioning) with the
   * system database identity for any new connection acquired inside the block.
   */
  public static <T> T asSystem(java.util.function.Supplier<T> action) {
    int previous = SYSTEM_DEPTH.get();
    SYSTEM_DEPTH.set(previous + 1);
    try {
      return action.get();
    } finally {
      if (previous == 0) SYSTEM_DEPTH.remove();
      else SYSTEM_DEPTH.set(previous);
    }
  }

  static String current(String trustedIssuer) {
    if (REQUEST.get() == null || SYSTEM_DEPTH.get() > 0) return SYSTEM;
    return principal(SecurityContextHolder.getContext().getAuthentication(), trustedIssuer);
  }

  /** The same identities as {@link AuthenticatedUserService#requireUser(Authentication)}. */
  static String principal(Authentication authentication, String trustedIssuer) {
    if (authentication == null || !authentication.isAuthenticated()
        || authentication instanceof AnonymousAuthenticationToken) return NOBODY;
    if (authentication instanceof JwtAuthenticationToken bearer) {
      String issuer = bearer.getToken().getClaimAsString("iss");
      if (trustedIssuer.isBlank() || !trustedIssuer.equals(issuer) || issuer.indexOf('|') >= 0) return NOBODY;
      return named(issuer, bearer.getToken().getSubject());
    }
    if (authentication instanceof OAuth2AuthenticationToken session) {
      String provider = session.getAuthorizedClientRegistrationId();
      if (!java.util.Set.of("google", "azure", "oidc").contains(provider)) return NOBODY;
      if ("oidc".equals(provider)) {
        Object iss = session.getPrincipal().getAttribute("iss");
        String resolvedIssuer = iss != null && !iss.toString().isBlank() ? iss.toString().trim() : trustedIssuer;
        if (resolvedIssuer == null || resolvedIssuer.isBlank() || resolvedIssuer.indexOf('|') >= 0) return NOBODY;
        return named(resolvedIssuer, session.getPrincipal().getAttribute("sub"));
      }
      return named(provider, session.getPrincipal().getAttribute("sub"));
    }
    if (authentication.getPrincipal() instanceof UserDetails user) return named("local", user.getUsername());
    return NOBODY;
  }

  private static String named(String issuer, String subject) {
    return subject == null || subject.isBlank() ? NOBODY : issuer + "|" + subject;
  }
}
