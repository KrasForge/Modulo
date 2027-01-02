package com.modulo.security.isolation;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * One row of owner B in every table. All rows share one identifier per type, so an identifier put
 * into any URL, parameter or body names something that exists and belongs to B.
 */
final class OwnerSeed {
  static final long A = 900101, B = 900202, REVIEWER = 900303;
  static final UUID B_UUID = UUID.fromString("b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0");
  static final String B_KEY = "b-object";
  /** In every text column of B that is not an identifier. Must never reach A. */
  static final String SECRET = "SECRET-OF-B";

  /** Not owned by anybody: accounts, history of the schema, signing keys, a singleton. */
  private static final Set<String> SKIP = Set.of(
      "public.users", "public.modulo_schema_history", "public.plugin_state_storage", "public.approval_signing_keys");

  private static final Map<String, Object> VALUES = new HashMap<>();
  static {
    for (String column : List.of("tlp", "tlp_ceiling", "default_tlp")) VALUES.put(column, "amber");
    VALUES.put("approver_id", REVIEWER);
    VALUES.put("approver_ref", Long.toString(REVIEWER));
    VALUES.put("confidence", 50);
    VALUES.put("outcome", "APPROVE");
    VALUES.put("retention_days", 30);
    VALUES.put("max_attempts", 3);
    VALUES.put("backoff_seconds", 60);
    VALUES.put("retry_backoff_seconds", 60);
    VALUES.put("payload_bytes", 10);
    VALUES.put("is_active", true);
    VALUES.put("enabled", true);
    VALUES.put("owner_verified", true);
    VALUES.put("deleted", false);
    VALUES.put("revoked", false);
    VALUES.put("algorithm", "Ed25519");
    VALUES.put("public.career_runs.kind", "stage");
    VALUES.put("custody_tier", "internal_eng");
    VALUES.put("public.inbox_boundary_items.tlp", "TLP:AMBER");
    VALUES.put("public.inbox_boundary_items.stream_kind", "raw_capture");
    VALUES.put("public.inbox_boundary_items.status", "triage");
    VALUES.put("public.inbox_decision_ledger.verdict", "approved_signed");
    VALUES.put("public.work_missions.tlp", "TLP:AMBER");
    VALUES.put("public.swe_wbs_packages.wbs_code", "1");
    VALUES.put("public.swe_wbs_packages.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_wbs_packages.parent_id", null);
    VALUES.put("public.swe_wbs_packages.mission_id", null);
    VALUES.put("public.swe_wbs_packages.open_questions", "[\"" + SECRET + "\"]");
    VALUES.put("public.swe_wbs_packages.acceptance_ears_json", "[]");
    VALUES.put("public.swe_wbs_packages.resource", "human");
    VALUES.put("public.swe_wbs_packages.change_capsule_id", "b-object");
    VALUES.put("public.swe_wbs_packages.status", "ready");
    VALUES.put("public.swe_pdm_links.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_pdm_links.relation_type", "FS");
    VALUES.put("public.swe_pdm_links.successor_id", UUID.fromString("b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1"));
    VALUES.put("public.swe_raid_register.raid_kind", "risk");
    VALUES.put("public.swe_raid_register.status", "open");
    VALUES.put("public.swe_daci_matrix.approver_id", B);
    VALUES.put("public.swe_daci_matrix.approver_kind", "human");
    VALUES.put("public.swe_daci_matrix.contributors", "[]");
    VALUES.put("public.swe_daci_matrix.informed", "[]");
    VALUES.put("public.swe_postmortems.kind", "incident");
    VALUES.put("public.swe_postmortems.whys", "[]");
    VALUES.put("public.swe_postmortems.status", "open");
    VALUES.put("public.swe_requirement_traces.code_refs", "[]");
    VALUES.put("public.swe_requirement_traces.test_refs", "[]");
    VALUES.put("public.swe_raid_register.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_daci_matrix.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_postmortems.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_requirement_traces.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_schedule_baselines.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_deployment_runs.repo", "KrasForge/Modulo");
    VALUES.put("public.swe_deployment_runs.wave_handoff_mode", "manual_gate");
    VALUES.put("public.swe_deployment_runs.status", "compiled");
    VALUES.put("public.swe_deployment_runs.wave_plan_json", "[]");
    VALUES.put("public.swe_deployment_cells.predicted_files_json", "[]");
    VALUES.put("public.swe_deployment_cells.steering_notes_json", "[]");
    VALUES.put("public.swe_deployment_cells.status", "queued");
    VALUES.put("public.work_missions.status", "active");
    VALUES.put("public.hw_systems.repo", "KrasForge/Modulo");
    VALUES.put("public.hw_systems.revision", "A");
    VALUES.put("public.hw_pbs_blocks.code", "B1");
    VALUES.put("public.hw_pbs_blocks.parent_id", null);
    VALUES.put("public.hw_pbs_blocks.block_kind", "board");
    VALUES.put("public.hw_pbs_blocks.stage_gate", "SRR");
    VALUES.put("public.hw_pbs_blocks.clauses_json", "[]");
    VALUES.put("public.hw_pbs_blocks.tpm_budgets_json", "[]");
    VALUES.put("public.hw_evidence.kind", "capture");
    VALUES.put("public.hw_evidence.revision", "A");
    VALUES.put("public.hw_evidence.result", "none");
    VALUES.put("public.hw_evidence.sha256", "b".repeat(64));
    VALUES.put("public.hw_bench_runs.revision", "A");
    VALUES.put("public.hw_bench_runs.serial", "SN-1");
    VALUES.put("public.hw_bench_runs.steps_json", "[]");
    VALUES.put("public.hw_bench_runs.result", "open");
    VALUES.put("public.hw_revision_errata.found_in_rev", "A");
    VALUES.put("public.hw_revision_errata.target_fix_rev", "B");
    VALUES.put("public.hw_revision_errata.severity", "silk_minor");
    VALUES.put("public.hw_dfmea_items.status", "open");
    VALUES.put("public.hw_tasks.task_kind", "work");
    VALUES.put("public.hw_task_links.relation_type", "FS");
    VALUES.put("public.hw_task_links.successor_id", UUID.fromString("b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1"));
    VALUES.put("public.hw_gate_reviews.gate", "PDR");
    VALUES.put("public.hw_gate_reviews.package_sha256", "b".repeat(64));
    VALUES.put("public.hw_instruments.kind", "other");
    VALUES.put("public.hw_instrument_checks.kind", "esd");
    VALUES.put("public.work_mission_epistemic_items.kind", "decision");
    VALUES.put("public.work_mission_tasks.kind", "human_task");
    VALUES.put("application.attachments.container_name", "local");
    VALUES.put("public.approval_requests.state", "PENDING");
    VALUES.put("public.approval_events.state", "PENDING");
    VALUES.put("public.cti_notes.kind", "note");
    VALUES.put("public.cti_notes.opinion", null);
    VALUES.put("public.cti_objects.kind", "actor");
    VALUES.put("public.cti_relationships.target_id", UUID.fromString("b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1"));
    VALUES.put("public.cti_taxii_feeds.poll_minutes", 60);
    VALUES.put("public.dossiers.body", "{}");
    VALUES.put("public.dossiers.integrity", "digest");
    VALUES.put("public.dossiers.sha256", "b".repeat(64));
    VALUES.put("public.evidence_bundles.bundle", "{}");
    VALUES.put("public.evidence_bundles.bundle_sha256", "b".repeat(64));
    VALUES.put("public.evidence_bundles.publications", "[]");
    VALUES.put("public.evidence_bundles.verdict", "SUPPORTED");
    VALUES.put("public.stock_bookings.lines", "[]");
    VALUES.put("public.inbox_cards.artifact_sha256", "b".repeat(64));
    VALUES.put("public.inbox_cards.kind", "entity_match");
    VALUES.put("public.inbox_cards.source", "noesis");
    VALUES.put("public.inbox_cards.state", "OPEN");
    VALUES.put("public.inbox_deliveries.state", "DELIVERED");
    VALUES.put("public.inbox_receipts.artifact_checked", "card");
    VALUES.put("public.inbox_receipts.artifact_sha256", "b".repeat(64));
    VALUES.put("public.inbox_receipts.outcome", "APPROVED");
    VALUES.put("public.note_property_definitions.value_type", "text");
    VALUES.put("public.plugin_registry.runtime", "BLUEPRINT");
    VALUES.put("public.plugin_registry.status", "ACTIVE");
    VALUES.put("public.plugin_registry.type", "INTERNAL");
    VALUES.put("public.praxis_effect_decisions.status", "accepted");
    VALUES.put("public.praxis_stream_cursors.state", "finished");
    VALUES.put("public.user_auth_providers.auth_provider", "OIDC");
    VALUES.put("public.tasks.priority", "MEDIUM");
    VALUES.put("public.tasks.status", "TODO");
    VALUES.put("public.offline_notes.sync_status", "SYNCED");
    VALUES.put("public.plugin_submissions.developer_email", "user-" + B + "@example.test");
    VALUES.put("public.plugin_submissions.status", "PENDING_REVIEW");
    VALUES.put("public.domain_events.state", "PENDING");
    VALUES.put("public.praxis_trigger_runs.state", "running");
    VALUES.put("public.workflow_ops_policies.route", "INBOX");
    VALUES.put("public.workflow_runs.state", "SUCCEEDED");
    VALUES.put("public.workflow_steps.state", "SUCCEEDED");
    VALUES.put("public.workflow_schedule_jobs.state", "DELIVERED");
    VALUES.put("public.workspace_pack_installations.state", "ACTIVE");
    VALUES.put("public.workspace_pack_operations.kind", "INSTALL");
    VALUES.put("public.workspace_pack_operations.status", "SUCCEEDED");
    VALUES.put("public.workspace_pack_publications.state", "PUBLISHED");
  }

  private OwnerSeed() {}

  static List<String> tables(JdbcTemplate superuser) {
    return superuser.queryForList("select table_schema||'.'||table_name from information_schema.tables "
        + "where table_schema in ('public','application') and table_type='BASE TABLE' order by 1", String.class)
        .stream().filter(table -> !SKIP.contains(table)).toList();
  }

  static void reset(JdbcTemplate superuser, List<String> tables) {
    superuser.execute("truncate " + String.join(",", tables) + ", users cascade");
    // Away from the seeded numbers, or the first insert of an endpoint collides with them.
    superuser.execute("do $$ declare s regclass; begin for s in select c.oid::regclass from pg_class c "
        + "join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'S' and n.nspname in ('public', 'application') "
        + "loop perform setval(s, 5000000); end loop; end $$");
    insert(superuser, tables);
  }

  static void insert(JdbcTemplate superuser, List<String> tables) {
    for (long id : new long[] {A, B, REVIEWER}) {
      superuser.update("insert into users(id,username,email,oidc_sub,jwt_issuer) values (?,?,?,?,?)",
          id, "user-" + id, "user-" + id + "@example.test", "sub-" + id, OwnerIsolationTest.ISSUER);
    }
    var failures = new ArrayList<String>();
    for (String table : tables) {
      var names = new ArrayList<String>();
      var holders = new ArrayList<String>();
      var arguments = new ArrayList<Object>();
      for (var column : superuser.queryForList("select column_name name, udt_name type, "
          + "coalesce(character_maximum_length, 1000) size from information_schema.columns "
          + "where table_schema||'.'||table_name=? and is_generated='NEVER' order by ordinal_position", table)) {
        String name = (String) column.get("name");
        String type = (String) column.get("type");
        Object value = value(table, name, type, ((Number) column.get("size")).intValue());
        if (value == null) continue;
        names.add('"' + name + '"');
        holders.add("cast(? as " + (type.startsWith("_") ? type.substring(1) + "[]" : type) + ")");
        arguments.add(value);
      }
      try {
        // "replica" leaves out foreign keys and state-machine triggers, not checks.
        superuser.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) connection -> {
          try (var mode = connection.createStatement()) {
            mode.execute("set session_replication_role=replica");
            try (var insert = connection.prepareStatement("insert into " + table + "(" + String.join(",", names)
                + ") values (" + String.join(",", holders) + ")")) {
              for (int i = 0; i < arguments.size(); i++) insert.setObject(i + 1, arguments.get(i));
              insert.executeUpdate();
            } finally {
              mode.execute("set session_replication_role=default");
            }
          }
          return null;
        });
      } catch (Exception failure) {
        failures.add(table + ": " + failure.getMessage());
      }
    }
    if (!failures.isEmpty()) throw new AssertionError("Cannot seed:\n" + String.join("\n", failures));
  }

  private static Object value(String table, String name, String type, int size) {
    if (VALUES.containsKey(table + "." + name)) return VALUES.get(table + "." + name);
    if (VALUES.containsKey(name)) return VALUES.get(name);
    boolean identifier = name.matches("(.*_)?(id|key|name|namespace|token|hash|ref|sub|digest|cid)|version|zone|cron");
    boolean owner = name.matches("(owner|user|author|requester)_(id|ref)");
    return switch (type) {
      case "int8" -> identifier ? B : 1L;
      case "int4", "int2" -> 1;
      case "uuid" -> B_UUID;
      case "varchar", "text", "bpchar" -> {
        String text = owner ? Long.toString(B) : identifier ? B_KEY : SECRET;
        yield text.length() > size ? text.substring(0, size) : text;
      }
      case "json", "jsonb" -> "{\"note\":\"" + SECRET + "\"}";
      case "bool" -> false;
      case "timestamp", "timestamptz" -> java.sql.Timestamp.from(java.time.Instant.now().plusSeconds(86400));
      case "date" -> java.sql.Date.valueOf(java.time.LocalDate.now());
      case "bytea" -> new byte[32];
      case "numeric", "float8", "float4" -> 1.0;
      default -> null;
    };
  }

  /** Changes when any row that existed at seeding time is changed or deleted. */
  static Map<String, String> fingerprint(JdbcTemplate superuser, List<String> tables) {
    var result = new TreeMap<String, String>();
    for (String table : tables) {
      result.put(table, String.valueOf(superuser.queryForList("select md5(t::text) from " + table + " t", String.class)));
    }
    return result;
  }
}
