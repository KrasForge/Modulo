package com.modulo.security;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;

/**
 * The PostgreSQL pool. Every connection it hands out names the caller for the row policies, so
 * statements outside a transaction are covered as well; SET LOCAL would only reach transactions.
 * The binding replaces whatever the previous borrower left behind.
 */
public class OwnerBoundDataSource extends HikariDataSource {
  private final String trustedIssuer;
  private volatile String requestRole = "none";

  public OwnerBoundDataSource(HikariConfig config, String trustedIssuer) {
    super(config);
    this.trustedIssuer = trustedIssuer;
  }

  /** The role requests run as; "none" keeps the login role. */
  void useRequestRole(String role) {
    requestRole = role;
  }

  @Override
  public Connection getConnection() throws SQLException {
    Connection connection = super.getConnection();
    try {
      bind(connection, DatabaseOwner.current(trustedIssuer));
      return connection;
    } catch (SQLException | RuntimeException failure) {
      connection.close();
      throw failure;
    }
  }

  private void bind(Connection connection, String owner) throws SQLException {
    String role = DatabaseOwner.SYSTEM.equals(owner) ? "none" : requestRole;
    String issuer = "";
    String subject = "";
    int sep = owner == null ? -1 : owner.indexOf('|');
    if (sep > 0 && sep + 1 < owner.length()) {
      issuer = owner.substring(0, sep);
      subject = owner.substring(sep + 1);
    }
    try (PreparedStatement statement = connection.prepareStatement(
        "select set_config('role', ?, false), set_config('app.current_owner', ?, false),"
            + " set_config('app.current_jwt_issuer', ?, false), set_config('app.current_jwt_subject', ?, false)")) {
      statement.setString(1, role);
      statement.setString(2, owner);
      statement.setString(3, issuer);
      statement.setString(4, subject);
      statement.execute();
    }
  }
}
