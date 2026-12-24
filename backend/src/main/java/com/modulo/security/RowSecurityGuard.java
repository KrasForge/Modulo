package com.modulo.security;

import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Row policies do not apply to superusers. For such a login this gives requests the role
 * {@value #ROLE}, which they do apply to; if that is impossible the backend does not start.
 * Done here and not in a migration, because roles and grants are not part of a restored dump.
 */
@Component
@DependsOnDatabaseInitialization
public class RowSecurityGuard {
  private static final Logger log = LoggerFactory.getLogger(RowSecurityGuard.class);
  static final String ROLE = "modulo_request";

  public RowSecurityGuard(DataSource source) {
    if (source instanceof OwnerBoundDataSource pool) apply(pool);
  }

  static void apply(OwnerBoundDataSource pool) {
    var jdbc = new JdbcTemplate(pool);
    var login = jdbc.queryForMap(
        "select rolsuper, rolbypassrls, rolcreaterole from pg_roles where rolname = session_user");
    if (!(Boolean) login.get("rolsuper") && !(Boolean) login.get("rolbypassrls")) {
      log.info("Row-level security applies to the database login itself");
      return;
    }
    if (!(Boolean) login.get("rolsuper") && !(Boolean) login.get("rolcreaterole")) {
      throw new IllegalStateException("The database login bypasses row-level security and cannot create the role "
          + ROLE + ". Use a login without BYPASSRLS.");
    }
    // Several backends may start at once.
    jdbc.execute("""
        do $$ begin
          perform pg_advisory_xact_lock(3938382038);
          if not exists (select from pg_roles where rolname = 'modulo_request') then
            create role modulo_request nologin nosuperuser nobypassrls;
          end if;
          if not pg_has_role(session_user, 'modulo_request', 'member') then
            execute format('grant modulo_request to %I', session_user);
          end if;
          grant usage on schema public, application to modulo_request;
          grant select, insert, update, delete on all tables in schema public, application to modulo_request;
          grant usage, select, update on all sequences in schema public, application to modulo_request;
          grant execute on all functions in schema public, application to modulo_request;
          -- Has no row policy (V43); requests read it through application.search_notes, which has the rights of its owner.
          if to_regclass('application.note_search') is not null then
            revoke all on application.note_search from modulo_request;
          end if;
          if to_regclass('public.modulo_schema_history') is not null then
            revoke insert, update, delete on public.modulo_schema_history from modulo_request;
          end if;
        end $$""");
    pool.useRequestRole(ROLE);
    log.info("Row-level security: requests run as {}", ROLE);
  }
}
