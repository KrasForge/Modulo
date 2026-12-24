package com.modulo.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Makes every database connection of a request carry the caller's identity (MODULO-INV-01).
 * Public routes stay unmarked: they have no principal and check a stored token themselves.
 */
public class DatabaseOwnerFilter extends OncePerRequestFilter {
  private final RequestMatcher[] publicRoutes;

  public DatabaseOwnerFilter(RequestMatcher[] publicRoutes) {
    this.publicRoutes = publicRoutes;
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    for (RequestMatcher route : publicRoutes) {
      if (route.matches(request)) {
        chain.doFilter(request, response);
        return;
      }
    }
    boolean outermost = DatabaseOwner.enterRequest();
    try {
      chain.doFilter(request, response);
    } finally {
      if (outermost) DatabaseOwner.leaveRequest();
    }
  }

  @Override
  protected boolean shouldNotFilterAsyncDispatch() {
    return false;
  }

  @Override
  protected boolean shouldNotFilterErrorDispatch() {
    return false;
  }
}
