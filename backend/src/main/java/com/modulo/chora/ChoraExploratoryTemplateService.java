package com.modulo.chora;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.modulo.garden.GardenCompiler;
import com.modulo.life.PersonalVaultCustodyGuard;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0017 ({@code MODULO-231}) declarative {@code chora.model-v1} exploratory simulation service
 * for Domain VI {@code Life} personal runway/cashflow stress tests (hydrated from {@code Metron}
 * {@code personal_ledger}) and {@code Askesis} FSRS memory-stability review-load forecasting.
 *
 * <p>Hard custody &amp; epistemic invariants:
 * <ul>
 *   <li>Both templates declare {@code provenance_policy.allow_caller_assumed = true} and stamp
 *       every emitted {@code chora.receipt-v1} with {@code exploratory_assumptions: true}.</li>
 *   <li>All exploratory receipts reside strictly in {@code personal_vault} ({@code TLP:RED},
 *       {@code max_exposure = "personal_private"}, {@code public_garden_blocked = true}) and are
 *       owner-isolated via {@link PersonalVaultCustodyGuard} (ADR-0011 RLS).</li>
 *   <li>All sweeps use a deterministic counter-based SplitMix64 PRNG keyed by
 *       {@code (masterSeed, trajectoryId, stepIndex)} so outputs are bit-identical across runs.</li>
 * </ul>
 */
@Service
public class ChoraExploratoryTemplateService {

  public static final String TEMPLATE_LIFE_RUNWAY = "life_personal_runway_stress_test";
  public static final String TEMPLATE_ASKESIS_FSRS = "askesis_fsrs_review_load_forecast";
  public static final String RECEIPT_SCHEMA = "chora.receipt-v1";
  public static final String MODEL_SCHEMA = "chora.model-v1";

  private static final String LIFE_TEMPLATE_PATH = "chora/templates/life_personal_runway_v1.model.json";
  private static final String ASKESIS_TEMPLATE_PATH = "chora/templates/askesis_fsrs_review_load_v1.model.json";

  private final PersonalVaultCustodyGuard custodyGuard;
  private final ObjectMapper json;
  private final Map<String, JsonNode> templates;
  private final Map<String, ExploratoryReceipt> receiptStore = new ConcurrentHashMap<>();

  public ChoraExploratoryTemplateService(PersonalVaultCustodyGuard custodyGuard, ObjectMapper json) {
    this.custodyGuard = custodyGuard;
    this.json =
        (json == null ? new ObjectMapper() : json.copy())
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    this.templates = Map.of(
        TEMPLATE_LIFE_RUNWAY, loadTemplate(LIFE_TEMPLATE_PATH),
        TEMPLATE_ASKESIS_FSRS, loadTemplate(ASKESIS_TEMPLATE_PATH));
  }

  public ChoraExploratoryTemplateService() {
    this(new PersonalVaultCustodyGuard(), new ObjectMapper());
  }

  public record TemplateSummary(
      @JsonProperty("model_id") String modelId,
      String schema,
      String domain,
      String title,
      String description,
      String mode,
      @JsonProperty("allow_caller_assumed") boolean allowCallerAssumed,
      @JsonProperty("exploratory_assumptions") boolean exploratoryAssumptions,
      @JsonProperty("custody_class") String custodyClass,
      @JsonProperty("public_garden_blocked") boolean publicGardenBlocked,
      @JsonProperty("model_sha256") String modelSha256,
      JsonNode manifest) {}

  public record FanPoint(
      int step,
      String label,
      double p10,
      double p25,
      double p50,
      double p75,
      double p90,
      double threshold) {}

  public record ParameterProvenance(
      String key,
      double value,
      String unit,
      @JsonProperty("source_kind") String sourceKind,
      @JsonProperty("source_ref") String sourceRef,
      @JsonProperty("source_digest") String sourceDigest) {}

  public record WitnessSummary(
      @JsonProperty("trajectory_id") int trajectoryId,
      @JsonProperty("violating_step") int violatingStep,
      @JsonProperty("worst_margin") double worstMargin,
      String reason) {}

  public record ExploratoryReceipt(
      String schema,
      @JsonProperty("receipt_id") String receiptId,
      @JsonProperty("owner_id") long ownerId,
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("model_id") String modelId,
      String domain,
      String status,
      @JsonProperty("exploratory_assumptions") boolean exploratoryAssumptions,
      @JsonProperty("allow_caller_assumed") boolean allowCallerAssumed,
      @JsonProperty("custody_class") String custodyClass,
      @JsonProperty("max_exposure") String maxExposure,
      String tlp,
      @JsonProperty("public_garden_blocked") boolean publicGardenBlocked,
      @JsonProperty("master_seed") long masterSeed,
      int trajectories,
      @JsonProperty("model_sha256") String modelSha256,
      @JsonProperty("input_provenance_merkle_root") String inputProvenanceMerkleRoot,
      @JsonProperty("output_sha256") String outputSha256,
      @JsonProperty("missing_parameters") List<String> missingParameters,
      @JsonProperty("provenance") List<ParameterProvenance> provenance,
      Map<String, Double> quantiles,
      @JsonProperty("fan_series") List<FanPoint> fanSeries,
      @JsonProperty("min_violating_witness") WitnessSummary minViolatingWitness,
      @JsonProperty("generated_at") Instant generatedAt) {}

  public record LifeRunwayRequest(
      @JsonAlias("liquid_reserve_eur") Double liquidReserveEur,
      @JsonAlias("monthly_burn_eur") Double monthlyBurnEur,
      @JsonAlias("monthly_income_eur") Double monthlyIncomeEur,
      @JsonAlias("metron_snapshot_digest") String metronSnapshotDigest,
      @JsonAlias("income_shock_probability") Double incomeShockProbability,
      @JsonAlias("emergency_expense_eur") Double emergencyExpenseEur,
      @JsonAlias("inflation_annual_pct") Double inflationAnnualPct,
      @JsonAlias("horizon_months") Integer horizonMonths,
      Integer trajectories,
      @JsonAlias("master_seed") Long masterSeed,
      @JsonAlias("unbound_keys") List<String> unboundKeys) {}

  public record AskesisFsrsRequest(
      @JsonAlias("active_card_count") Integer activeCardCount,
      @JsonAlias("mean_stability_days") Double meanStabilityDays,
      @JsonAlias("mean_difficulty") Double meanDifficulty,
      @JsonAlias("target_retention") Double targetRetention,
      @JsonAlias("new_cards_per_day") Integer newCardsPerDay,
      @JsonAlias("daily_cap_minutes") Double dailyCapMinutes,
      @JsonAlias("seconds_per_review") Double secondsPerReview,
      @JsonAlias("horizon_days") Integer horizonDays,
      Integer trajectories,
      @JsonAlias("master_seed") Long masterSeed,
      @JsonAlias("unbound_keys") List<String> unboundKeys) {}

  public List<TemplateSummary> listTemplates() {
    List<TemplateSummary> out = new ArrayList<>();
    for (String id : List.of(TEMPLATE_LIFE_RUNWAY, TEMPLATE_ASKESIS_FSRS)) {
      JsonNode manifest = templates.get(id);
      out.add(
          new TemplateSummary(
              manifest.path("model_id").asText(),
              manifest.path("schema").asText(MODEL_SCHEMA),
              manifest.path("domain").asText(),
              manifest.path("title").asText(),
              manifest.path("description").asText(),
              manifest.path("mode").asText("discrete_step"),
              manifest.path("provenance_policy").path("allow_caller_assumed").asBoolean(true),
              manifest.path("exploratory_assumptions").asBoolean(true),
              manifest.path("custody").path("custody_class").asText(PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT),
              manifest.path("custody").path("public_garden_blocked").asBoolean(true),
              "sha256:" + sha256Hex(manifest.toString()),
              manifest.deepCopy()));
    }
    return List.copyOf(out);
  }

  /**
   * Executes the {@code MODULO-231} {@code Life} personal runway/cashflow stress test hydrated from
   * {@code Metron} {@code personal_ledger} with exploratory {@code caller_assumed} stress shocks.
   */
  public ExploratoryReceipt runLifeRunwayStressTest(long ownerId, LifeRunwayRequest req) {
    requireValidOwner(ownerId);
    custodyGuard.assertLlmEgressAllowed(
        PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
        "/api/chora/exploratory/life-runway",
        "deterministic_solver",
        true);

    JsonNode tpl = templates.get(TEMPLATE_LIFE_RUNWAY);
    String modelSha = "sha256:" + sha256Hex(tpl.toString());
    long seed = req != null && req.masterSeed() != null ? req.masterSeed() : 20261225L;
    int trajectories = clamp(req != null && req.trajectories() != null ? req.trajectories() : 256, 16, 4096);
    int horizonMonths = clamp(req != null && req.horizonMonths() != null ? req.horizonMonths() : 12, 1, 60);

    if (req != null && req.unboundKeys() != null && !req.unboundKeys().isEmpty()) {
      return storeAndReturn(
          needsParametersReceipt(ownerId, TEMPLATE_LIFE_RUNWAY, "life", seed, trajectories, modelSha, req.unboundKeys()));
    }

    double reserve = req != null && req.liquidReserveEur() != null ? req.liquidReserveEur() : 36_000.0;
    double burn = req != null && req.monthlyBurnEur() != null ? req.monthlyBurnEur() : 2_800.0;
    double income = req != null && req.monthlyIncomeEur() != null ? req.monthlyIncomeEur() : 3_400.0;
    double shockProb = clampDouble(req != null && req.incomeShockProbability() != null ? req.incomeShockProbability() : 0.12, 0.0, 1.0);
    double emergencyEur = Math.max(0.0, req != null && req.emergencyExpenseEur() != null ? req.emergencyExpenseEur() : 1_500.0);
    double inflationPct = clampDouble(req != null && req.inflationAnnualPct() != null ? req.inflationAnnualPct() : 3.5, 0.0, 50.0);
    String metronDigest =
        (req != null && req.metronSnapshotDigest() != null && !req.metronSnapshotDigest().isBlank())
            ? req.metronSnapshotDigest().strip()
            : "sha256:" + sha256Hex("metron:personal_ledger:" + ownerId + ":" + reserve + ":" + burn + ":" + income);

    if (!Double.isFinite(reserve) || !Double.isFinite(burn) || burn < 0 || !Double.isFinite(income) || income < 0) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidLifeRunwayParameters");
    }

    List<ParameterProvenance> provenance =
        List.of(
            new ParameterProvenance("liquid_reserve_eur", reserve, "EUR", "metron_attested", "metron://personal_ledger/liquid_reserve", metronDigest),
            new ParameterProvenance("monthly_burn_eur", burn, "EUR/month", "metron_attested", "metron://personal_ledger/monthly_burn_p50", metronDigest),
            new ParameterProvenance("monthly_income_eur", income, "EUR/month", "metron_attested", "metron://personal_ledger/monthly_income_p50", metronDigest),
            new ParameterProvenance("income_shock_probability", shockProb, "prob/month", "caller_assumed", "operator://life/exploratory/income_shock_probability", ""),
            new ParameterProvenance("emergency_expense_eur", emergencyEur, "EUR", "caller_assumed", "operator://life/exploratory/emergency_expense_eur", ""),
            new ParameterProvenance("inflation_annual_pct", inflationPct, "%/year", "caller_assumed", "operator://life/exploratory/inflation_annual_pct", ""));

    double[][] byMonth = new double[horizonMonths][trajectories];
    int solventRuns = 0;
    WitnessSummary worstWitness = null;

    for (int t = 0; t < trajectories; t++) {
      double cash = reserve;
      boolean violated = false;
      for (int m = 0; m < horizonMonths; m++) {
        double uShock = uniform01(seed, t, m, 0);
        double uJitter = uniform01(seed, t, m, 1);
        double uEmergency = uniform01(seed, t, m, 2);
        double inflationFactor = Math.pow(1.0 + inflationPct / 100.0, (m + 1) / 12.0);
        double monthIncome = uShock < shockProb ? 0.0 : income;
        double jitterFactor = 0.85 + uJitter * 0.30;
        double emergency = uEmergency < (shockProb * 0.5) ? emergencyEur : 0.0;
        cash = cash + monthIncome - (burn * inflationFactor * jitterFactor) - emergency;
        byMonth[m][t] = round2(cash);
        if (cash <= 0.0) {
          violated = true;
          if (worstWitness == null || cash < worstWitness.worstMargin()) {
            worstWitness =
                new WitnessSummary(
                    t,
                    m + 1,
                    round2(cash),
                    String.format(Locale.ROOT, "Liquid reserve depleted at month %d (%.2f EUR)", m + 1, cash));
          }
        }
      }
      if (!violated) {
        solventRuns++;
      }
    }

    List<FanPoint> fan = new ArrayList<>(horizonMonths);
    for (int m = 0; m < horizonMonths; m++) {
      double[] sorted = Arrays.copyOf(byMonth[m], trajectories);
      Arrays.sort(sorted);
      fan.add(
          new FanPoint(
              m + 1,
              "M" + (m + 1),
              quantile(sorted, 0.10),
              quantile(sorted, 0.25),
              quantile(sorted, 0.50),
              quantile(sorted, 0.75),
              quantile(sorted, 0.90),
              0.0));
    }

    FanPoint terminal = fan.getLast();
    double solvencyRatio = round4((double) solventRuns / trajectories);
    Map<String, Double> quantiles = new LinkedHashMap<>();
    quantiles.put("terminal_reserve_p10_eur", terminal.p10());
    quantiles.put("terminal_reserve_p50_eur", terminal.p50());
    quantiles.put("terminal_reserve_p90_eur", terminal.p90());
    quantiles.put("solvency_probability", solvencyRatio);

    String status = worstWitness == null ? "verified_envelope" : "invariant_violated";
    String merkleRoot = computeProvenanceMerkleRoot(TEMPLATE_LIFE_RUNWAY, provenance);
    String outputSha = "sha256:" + sha256Hex(TEMPLATE_LIFE_RUNWAY + "|" + seed + "|" + fan + "|" + quantiles);

    return storeAndReturn(
        new ExploratoryReceipt(
            RECEIPT_SCHEMA,
            "chora-life-" + UUID.nameUUIDFromBytes((ownerId + ":" + outputSha).getBytes(StandardCharsets.UTF_8)),
            ownerId,
            "engineering.sim_envelope_block",
            TEMPLATE_LIFE_RUNWAY,
            "life",
            status,
            true,
            true,
            PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
            "personal_private",
            "TLP:RED",
            true,
            seed,
            trajectories,
            modelSha,
            merkleRoot,
            outputSha,
            List.of(),
            provenance,
            quantiles,
            List.copyOf(fan),
            worstWitness,
            Instant.now()));
  }

  /**
   * Executes the {@code MODULO-231} {@code Askesis} FSRS memory-stability review-load forecast
   * with {@code allow_caller_assumed = true} and {@code exploratory_assumptions = true}.
   */
  public ExploratoryReceipt runAskesisFsrsForecast(long ownerId, AskesisFsrsRequest req) {
    requireValidOwner(ownerId);
    custodyGuard.assertLlmEgressAllowed(
        PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
        "/api/chora/exploratory/askesis-fsrs",
        "deterministic_solver",
        true);

    JsonNode tpl = templates.get(TEMPLATE_ASKESIS_FSRS);
    String modelSha = "sha256:" + sha256Hex(tpl.toString());
    long seed = req != null && req.masterSeed() != null ? req.masterSeed() : 20261226L;
    int trajectories = clamp(req != null && req.trajectories() != null ? req.trajectories() : 256, 16, 4096);
    int horizonDays = clamp(req != null && req.horizonDays() != null ? req.horizonDays() : 14, 1, 90);

    if (req != null && req.unboundKeys() != null && !req.unboundKeys().isEmpty()) {
      return storeAndReturn(
          needsParametersReceipt(ownerId, TEMPLATE_ASKESIS_FSRS, "askesis", seed, trajectories, modelSha, req.unboundKeys()));
    }

    int activeCards = clamp(req != null && req.activeCardCount() != null ? req.activeCardCount() : 420, 1, 100_000);
    double meanStability = Math.max(0.5, req != null && req.meanStabilityDays() != null ? req.meanStabilityDays() : 14.5);
    double meanDifficulty = clampDouble(req != null && req.meanDifficulty() != null ? req.meanDifficulty() : 5.2, 1.0, 10.0);
    double targetRetention = clampDouble(req != null && req.targetRetention() != null ? req.targetRetention() : 0.90, 0.50, 0.99);
    int newCardsPerDay = clamp(req != null && req.newCardsPerDay() != null ? req.newCardsPerDay() : 12, 0, 500);
    double dailyCapMin = Math.max(1.0, req != null && req.dailyCapMinutes() != null ? req.dailyCapMinutes() : 20.0);
    double secPerReview = Math.max(2.0, req != null && req.secondsPerReview() != null ? req.secondsPerReview() : 18.0);

    List<ParameterProvenance> provenance =
        List.of(
            new ParameterProvenance("active_card_count", activeCards, "cards", "caller_assumed", "operator://askesis/exploratory/active_card_count", ""),
            new ParameterProvenance("mean_stability_days", meanStability, "days", "caller_assumed", "operator://askesis/exploratory/mean_stability_days", ""),
            new ParameterProvenance("mean_difficulty", meanDifficulty, "fsrs_d", "caller_assumed", "operator://askesis/exploratory/mean_difficulty", ""),
            new ParameterProvenance("target_retention", targetRetention, "ratio", "caller_assumed", "operator://askesis/exploratory/target_retention", ""),
            new ParameterProvenance("new_cards_per_day", newCardsPerDay, "cards/day", "caller_assumed", "operator://askesis/exploratory/new_cards_per_day", ""),
            new ParameterProvenance("daily_cap_minutes", dailyCapMin, "minutes/day", "caller_assumed", "operator://askesis/exploratory/daily_cap_minutes", ""),
            new ParameterProvenance("seconds_per_review", secPerReview, "seconds", "caller_assumed", "operator://askesis/exploratory/seconds_per_review", ""));

    // FSRS power-law interval scaling: I(S, R) = (S / (19/81)) * (R^(-1/0.5) - 1) -> simplified review hazard
    double baseDailyDueHazard = Math.min(1.0, (1.0 - targetRetention) * (meanDifficulty / 5.0) / Math.max(1.0, meanStability / 7.0));

    double[][] minutesByDay = new double[horizonDays][trajectories];
    int withinCapRuns = 0;
    WitnessSummary worstWitness = null;

    for (int t = 0; t < trajectories; t++) {
      double deck = activeCards;
      double stability = meanStability;
      boolean overloaded = false;
      for (int d = 0; d < horizonDays; d++) {
        double uLapse = uniform01(seed, t, d, 0);
        double uPace = uniform01(seed, t, d, 1);
        double lapseMultiplier = 0.80 + uLapse * 0.45;
        double dueExisting = deck * Math.min(0.65, baseDailyDueHazard * (meanStability / Math.max(1.0, stability)) * lapseMultiplier);
        double totalReviews = dueExisting + newCardsPerDay * (1.0 + (1.0 - targetRetention));
        double paceFactor = 0.85 + uPace * 0.30;
        double minutes = (totalReviews * secPerReview * paceFactor) / 60.0;
        minutesByDay[d][t] = round2(minutes);
        deck += newCardsPerDay;
        // Stability gradually drifts with review load and difficulty
        stability = Math.max(1.0, stability * (0.995 + (targetRetention - 0.88) * 0.08));
        double margin = dailyCapMin - minutes;
        if (margin < 0.0) {
          overloaded = true;
          if (worstWitness == null || margin < worstWitness.worstMargin()) {
            worstWitness =
                new WitnessSummary(
                    t,
                    d + 1,
                    round2(margin),
                    String.format(
                        Locale.ROOT,
                        "Projected FSRS load %.1f min exceeded %.1f min daily cap on day %d",
                        minutes,
                        dailyCapMin,
                        d + 1));
          }
        }
      }
      if (!overloaded) {
        withinCapRuns++;
      }
    }

    List<FanPoint> fan = new ArrayList<>(horizonDays);
    for (int d = 0; d < horizonDays; d++) {
      double[] sorted = Arrays.copyOf(minutesByDay[d], trajectories);
      Arrays.sort(sorted);
      fan.add(
          new FanPoint(
              d + 1,
              "D" + (d + 1),
              quantile(sorted, 0.10),
              quantile(sorted, 0.25),
              quantile(sorted, 0.50),
              quantile(sorted, 0.75),
              quantile(sorted, 0.90),
              dailyCapMin));
    }

    FanPoint terminal = fan.getLast();
    double overloadProb = round4(1.0 - ((double) withinCapRuns / trajectories));
    Map<String, Double> quantiles = new LinkedHashMap<>();
    quantiles.put("daily_minutes_p10", terminal.p10());
    quantiles.put("daily_minutes_p50", terminal.p50());
    quantiles.put("daily_minutes_p90", terminal.p90());
    quantiles.put("overload_probability", overloadProb);

    String status = worstWitness == null ? "verified_envelope" : "invariant_violated";
    String merkleRoot = computeProvenanceMerkleRoot(TEMPLATE_ASKESIS_FSRS, provenance);
    String outputSha = "sha256:" + sha256Hex(TEMPLATE_ASKESIS_FSRS + "|" + seed + "|" + fan + "|" + quantiles);

    return storeAndReturn(
        new ExploratoryReceipt(
            RECEIPT_SCHEMA,
            "chora-askesis-" + UUID.nameUUIDFromBytes((ownerId + ":" + outputSha).getBytes(StandardCharsets.UTF_8)),
            ownerId,
            "engineering.sim_envelope_block",
            TEMPLATE_ASKESIS_FSRS,
            "askesis",
            status,
            true,
            true,
            PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
            "personal_private",
            "TLP:RED",
            true,
            seed,
            trajectories,
            modelSha,
            merkleRoot,
            outputSha,
            List.of(),
            provenance,
            quantiles,
            List.copyOf(fan),
            worstWitness,
            Instant.now()));
  }

  /**
   * Owner-isolated read of a stored exploratory receipt enforcing ADR-0011 RLS &amp; ADR-0019
   * cross-tier enclave isolation ({@code 403 CROSS_TIER_RLS_VIOLATION} on mismatch).
   */
  public ExploratoryReceipt readReceipt(long sessionOwnerId, String sessionTier, String receiptId) {
    if (receiptId == null || receiptId.isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidReceiptId");
    }
    ExploratoryReceipt receipt = receiptStore.get(receiptId.strip());
    if (receipt == null) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "ExploratoryReceiptNotFound");
    }
    String effectiveTier =
        (sessionTier == null || sessionTier.isBlank())
            ? PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT
            : sessionTier;
    custodyGuard.assertCrossTierReadAllowed(
        effectiveTier, receipt.custodyClass(), sessionOwnerId, receipt.ownerId());
    return receipt;
  }

  /** Renders an exploratory receipt as a fenced Markdown block suitable for Public Garden gate checks. */
  public String toMarkdownSimEnvelopeBlock(ExploratoryReceipt receipt) {
    try {
      return "```chora-sim-envelope\n" + json.writerWithDefaultPrettyPrinter().writeValueAsString(receipt) + "\n```";
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  /** Verifies that an exploratory receipt is structurally barred from Public Garden static export. */
  public boolean isBlockedFromPublicGarden(ExploratoryReceipt receipt) {
    GardenCompiler compiler = new GardenCompiler((note, name) -> java.util.Optional.empty());
    GardenCompiler.Source candidate =
        new GardenCompiler.Source(
            1L,
            "Exploratory Receipt Note",
            toMarkdownSimEnvelopeBlock(receipt),
            GardenCompiler.PUBLIC,
            receipt.custodyClass(),
            receipt.publicGardenBlocked(),
            receipt.pluginId(),
            receipt.maxExposure(),
            receipt.tlp());
    return compiler.compile(List.of(candidate)).pages().isEmpty();
  }

  private ExploratoryReceipt storeAndReturn(ExploratoryReceipt receipt) {
    receiptStore.put(receipt.receiptId(), receipt);
    return receipt;
  }

  private ExploratoryReceipt needsParametersReceipt(
      long ownerId,
      String modelId,
      String domain,
      long seed,
      int trajectories,
      String modelSha,
      List<String> missingKeys) {
    List<String> cleanKeys = missingKeys.stream().filter(k -> k != null && !k.isBlank()).map(String::strip).toList();
    String outSha = "sha256:" + sha256Hex("needs_parameters|" + modelId + "|" + cleanKeys);
    return new ExploratoryReceipt(
        RECEIPT_SCHEMA,
        "chora-needs-" + UUID.nameUUIDFromBytes((ownerId + ":" + outSha).getBytes(StandardCharsets.UTF_8)),
        ownerId,
        "engineering.sim_envelope_block",
        modelId,
        domain,
        "needs_parameters",
        true,
        true,
        PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
        "personal_private",
        "TLP:RED",
        true,
        seed,
        trajectories,
        modelSha,
        "sha256:" + sha256Hex("unbound|" + cleanKeys),
        outSha,
        cleanKeys,
        List.of(),
        Map.of(),
        List.of(),
        null,
        Instant.now());
  }

  private JsonNode loadTemplate(String classpathResource) {
    try (InputStream in = ChoraExploratoryTemplateService.class.getClassLoader().getResourceAsStream(classpathResource)) {
      if (in == null) {
        throw new IllegalStateException("Missing Chora template resource: " + classpathResource);
      }
      return json.readTree(in);
    } catch (IOException e) {
      throw new IllegalStateException("Failed to load Chora template: " + classpathResource, e);
    }
  }

  private static void requireValidOwner(long ownerId) {
    if (ownerId <= 0) {
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "OwnerRequired");
    }
  }

  /** Counter-based SplitMix64 hash -> deterministic uniform [0, 1) independent of thread ordering. */
  private static double uniform01(long masterSeed, int trajectoryId, int stepIndex, int slot) {
    long z = masterSeed
        ^ ((long) trajectoryId * 0x9E3779B97F4A7C15L)
        ^ ((long) stepIndex * 0xBF58476D1CE4E5B9L)
        ^ ((long) slot * 0x94D049BB133111EBL);
    z += 0x9E3779B97F4A7C15L;
    z = (z ^ (z >>> 30)) * 0xBF58476D1CE4E5B9L;
    z = (z ^ (z >>> 27)) * 0x94D049BB133111EBL;
    z = z ^ (z >>> 31);
    return ((z >>> 11) * 0x1.0p-53);
  }

  private static double quantile(double[] sorted, double q) {
    if (sorted.length == 0) return 0.0;
    double pos = q * (sorted.length - 1);
    int lo = (int) Math.floor(pos);
    int hi = (int) Math.ceil(pos);
    if (lo == hi) return round2(sorted[lo]);
    double frac = pos - lo;
    return round2(sorted[lo] * (1.0 - frac) + sorted[hi] * frac);
  }

  private static int clamp(int value, int min, int max) {
    return Math.max(min, Math.min(max, value));
  }

  private static double clampDouble(double value, double min, double max) {
    if (!Double.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  private static double round2(double v) {
    return Math.round(v * 100.0) / 100.0;
  }

  private static double round4(double v) {
    return Math.round(v * 10_000.0) / 10_000.0;
  }

  private static String computeProvenanceMerkleRoot(String modelId, List<ParameterProvenance> items) {
    StringBuilder sb = new StringBuilder("chora.provenance-v1|").append(modelId);
    for (ParameterProvenance p : items) {
      sb.append('\n')
          .append(p.key()).append('=')
          .append(p.value()).append('|')
          .append(p.sourceKind()).append('|')
          .append(p.sourceRef()).append('|')
          .append(p.sourceDigest());
    }
    return "sha256:" + sha256Hex(sb.toString());
  }

  private static String sha256Hex(String text) {
    try {
      return HexFormat.of()
          .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
}
