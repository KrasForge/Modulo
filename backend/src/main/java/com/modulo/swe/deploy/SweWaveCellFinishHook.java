package com.modulo.swe.deploy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.praxis.PraxisFinishHook;
import com.modulo.integrations.praxis.PraxisSubmissions;
import com.modulo.swe.EnclaveRecords;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Transitions {@code swe_deployment_cells} and linked {@code swe_wbs_packages} to arbitration
 * ({@code pr_ready} / {@code arbitration}) once a dispatched {@code swe-wave:<depId>:<cellId>}
 * Praxis process completes, capturing any pull request number and mutant kill percentage reported.
 * When the process fails instead, the cell shows as {@code failed} and can be retried.
 */
@Component
public class SweWaveCellFinishHook implements PraxisFinishHook {
  private static final Logger log = LoggerFactory.getLogger(SweWaveCellFinishHook.class);
  private static final Pattern WAVE_KEY = Pattern.compile(
      "^swe-wave:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"
          + ":([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?::.*)?$");
  private static final Pattern PR_URL = Pattern.compile("github\\.com/[^/\\s]+/[^/\\s]+/pull/([0-9]{1,7})");
  private static final Pattern PR_HASH = Pattern.compile("\\b(?:PR|pull request)\\s*#([0-9]{1,7})\\b", Pattern.CASE_INSENSITIVE);
  private static final Pattern MUTANT_PCT = Pattern.compile("mutant[s]?[^0-9\\n]{0,20}([0-9]{1,3}(?:\\.[0-9]{1,2})?)%", Pattern.CASE_INSENSITIVE);

  private final PraxisSubmissions submissions;
  private final JdbcTemplate jdbc;
  private final EnclaveRecords records;

  public SweWaveCellFinishHook(
      PraxisSubmissions submissions,
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      ObjectMapper json) {
    this.submissions = submissions;
    this.jdbc = jdbc;
    this.records = new EnclaveRecords(jdbc, transactions, json);
  }

  @Override
  public void onFinished(long ownerId, String processId, JsonNode process) {
    if (process == null || !"completed".equals(process.path("state").asText())) return;
    String key = submissions.idempotencyKey(ownerId, processId).orElse("");
    Matcher matcher = WAVE_KEY.matcher(key);
    if (!matcher.matches()) return;

    UUID deploymentId = UUID.fromString(matcher.group(1));
    UUID cellId = UUID.fromString(matcher.group(2));
    String enclave = resolveEnclave(process);
    String stdout = process.path("result").path("outcome").path("stdout").asText("");
    Integer prNumber = extractPrNumber(stdout);
    BigDecimal mutantPct = extractMutantPct(stdout);

    records.inside(enclave, () -> {
      jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
      List<String> rows = jdbc.queryForList(
          "select (to_jsonb(c) - 'owner_id' - 'custody_tier')::text from swe_deployment_cells c "
              + "where owner_id=? and custody_tier=? and deployment_id=? and cell_id=?",
          String.class, ownerId, enclave, deploymentId, cellId);
      if (rows.isEmpty()) return null;
      JsonNode existing = records.read(rows.get(0));
      String currentStatus = existing.path("status").asText("");
      if ("merged".equals(currentStatus) || "aborted".equals(currentStatus)) return null;

      jdbc.update(
          "update swe_deployment_cells set status='pr_ready', current_stage='arbitration_ready', "
              + "pr_number=coalesce(?, pr_number), mutant_kill_pct=coalesce(?, mutant_kill_pct), "
              + "finished_at=coalesce(finished_at, clock_timestamp()), updated_at=clock_timestamp() "
              + "where cell_id=? and deployment_id=? and owner_id=?",
          prNumber, mutantPct, cellId, deploymentId, ownerId);

      UUID packageId = UUID.fromString(existing.path("package_id").asText());
      List<String> pkgStatusRows = jdbc.queryForList(
          "select status from swe_wbs_packages where package_id=? and owner_id=? and custody_tier=?",
          String.class, packageId, ownerId, enclave);
      if (!pkgStatusRows.isEmpty() && !"merged".equals(pkgStatusRows.get(0))) {
        String fromStatus = pkgStatusRows.get(0);
        jdbc.update(
            "update swe_wbs_packages set status='arbitration', pr_number=coalesce(?, pr_number), "
                + "revision=revision+1, updated_at=clock_timestamp() where package_id=? and owner_id=?",
            prNumber, packageId, ownerId);
        if (!"arbitration".equals(fromStatus)) {
          jdbc.update(
              "insert into swe_package_transitions(owner_id, custody_tier, package_id, from_status, to_status, override_reason) "
                  + "values (?,?,?,?,?,?)",
              ownerId, enclave, packageId, fromStatus, "arbitration", "Praxis cell " + processId + " completed");
        }
      }

      log.info("Wave cell {} (deployment {}, process {}) completed -> pr_ready (PR={}, mutants={}%)",
          cellId, deploymentId, processId, prNumber, mutantPct);
      return null;
    });
  }

  @Override
  public void onFailed(long ownerId, String processId, JsonNode process) {
    if (process == null) return;
    Matcher matcher = WAVE_KEY.matcher(submissions.idempotencyKey(ownerId, processId).orElse(""));
    if (!matcher.matches()) return;
    UUID deploymentId = UUID.fromString(matcher.group(1));
    UUID cellId = UUID.fromString(matcher.group(2));
    String enclave = resolveEnclave(process);
    String state = process.path("state").asText("failed");
    String reason = process.path("result").path("outcome").path("reason").asText("");

    records.inside(enclave, () -> {
      jdbc.queryForObject("select set_config('app.current_owner', '*', true)", String.class);
      if (SweWaveDeploymentService.markCellFailed(jdbc, records, ownerId, enclave, deploymentId, cellId, processId,
          SweWaveDeploymentService.WAITING, "agent_failed", reason.isBlank() ? state : reason)) {
        log.warn("Wave cell {} (deployment {}, process {}) ended as {}: {}", cellId, deploymentId, processId, state, reason);
      }
      return null;
    });
  }

  static Integer extractPrNumber(String stdout) {
    if (stdout == null || stdout.isBlank()) return null;
    Matcher m = PR_URL.matcher(stdout);
    if (m.find()) return parsePositiveInt(m.group(1));
    m = PR_HASH.matcher(stdout);
    if (m.find()) return parsePositiveInt(m.group(1));
    return null;
  }

  static BigDecimal extractMutantPct(String stdout) {
    if (stdout == null || stdout.isBlank()) return null;
    Matcher m = MUTANT_PCT.matcher(stdout);
    if (!m.find()) return null;
    try {
      BigDecimal val = new BigDecimal(m.group(1));
      if (val.compareTo(BigDecimal.ZERO) >= 0 && val.compareTo(BigDecimal.valueOf(100)) <= 0) {
        return val;
      }
    } catch (NumberFormatException ignored) {
      // ignore malformed number
    }
    return null;
  }

  private static Integer parsePositiveInt(String raw) {
    try {
      int n = Integer.parseInt(raw);
      return n > 0 ? n : null;
    } catch (NumberFormatException ignored) {
      return null;
    }
  }

  private static String resolveEnclave(JsonNode process) {
    String raw = process.path("metadata").path("harness").path("enclave").asText("internal_eng");
    return EnclaveRecords.ENCLAVES.contains(raw) ? raw : "internal_eng";
  }
}
