package com.modulo.security;

import java.util.List;
import java.util.concurrent.Callable;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/** Runs code the way {@link DatabaseOwnerFilter} and the security chain run a request. */
public final class RequestIdentity {
  private RequestIdentity() {}

  public static <T> T as(String subject, String issuer, Callable<T> action) throws Exception {
    var jwt = Jwt.withTokenValue("t").header("alg", "none").claim("iss", issuer).subject(subject).build();
    SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt, List.of()));
    return anonymous(action);
  }

  /** With a superuser login, requests that keep the login role are not subject to any policy. */
  public static void enforcePolicies(javax.sql.DataSource pool, boolean enforce) {
    ((OwnerBoundDataSource) pool).useRequestRole(enforce ? RowSecurityGuard.ROLE : "none");
  }

  public static <T> T anonymous(Callable<T> action) throws Exception {
    DatabaseOwner.enterRequest();
    try {
      return action.call();
    } finally {
      DatabaseOwner.leaveRequest();
      SecurityContextHolder.clearContext();
    }
  }
}
