package com.modulo.chora;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.modulo.life.PersonalVaultCustodyGuard;
import com.modulo.security.AuthenticatedUserService;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0017 ({@code MODULO-230}, {@code MODULO-231}) REST endpoints for:
 * <ul>
 *   <li>Stateless 64-byte {@code CHORAVP1} bitemporal KG viewport decoding (zero DB writes).</li>
 *   <li>Declarative {@code chora.model-v1} exploratory {@code Life} runway &amp; {@code Askesis}
 *       FSRS templates under {@code personal_vault} owner RLS isolation.</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/chora")
public class ChoraController {

  private final ChoraExploratoryTemplateService exploratory;
  private final AuthenticatedUserService users;

  public ChoraController(
      ChoraExploratoryTemplateService exploratory, AuthenticatedUserService users) {
    this.exploratory = exploratory;
    this.users = users;
  }

  public record DecodeViewportRequest(@JsonAlias("frame_base64") String frameBase64) {}

  @GetMapping("/templates")
  public Map<String, Object> listTemplates() {
    users.requireUserId();
    List<ChoraExploratoryTemplateService.TemplateSummary> templates = exploratory.listTemplates();
    return Map.of("schema", "chora.model-v1", "templates", templates);
  }

  /**
   * Stateless {@code knowledge.chora_graph_explorer} decoder for 64-byte {@code CHORAVP1} frames
   * performing strictly zero database writes.
   */
  @PostMapping("/viewport/decode")
  public ChoraVp1Codec.DecodedViewport decodeViewport(@RequestBody DecodeViewportRequest request) {
    users.requireUserId();
    if (request == null || request.frameBase64() == null || request.frameBase64().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "MissingChoraVp1Frame");
    }
    byte[] bytes;
    try {
      bytes = Base64.getDecoder().decode(request.frameBase64().strip());
    } catch (IllegalArgumentException badBase64) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidChoraVp1Base64");
    }
    return ChoraVp1Codec.decode(bytes);
  }

  @PostMapping("/exploratory/life-runway")
  public ChoraExploratoryTemplateService.ExploratoryReceipt runLifeRunway(
      @RequestBody(required = false) ChoraExploratoryTemplateService.LifeRunwayRequest request) {
    return exploratory.runLifeRunwayStressTest(users.requireUserId(), request);
  }

  @PostMapping("/exploratory/askesis-fsrs")
  public ChoraExploratoryTemplateService.ExploratoryReceipt runAskesisFsrs(
      @RequestBody(required = false) ChoraExploratoryTemplateService.AskesisFsrsRequest request) {
    return exploratory.runAskesisFsrsForecast(users.requireUserId(), request);
  }

  @GetMapping("/exploratory/receipts/{receiptId}")
  public ChoraExploratoryTemplateService.ExploratoryReceipt getExploratoryReceipt(
      @PathVariable String receiptId,
      @RequestParam(defaultValue = PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT) String sessionTier) {
    return exploratory.readReceipt(users.requireUserId(), sessionTier, receiptId);
  }

  @ExceptionHandler(PersonalVaultCustodyGuard.PersonalVaultCustodyException.class)
  ResponseEntity<Map<String, String>> custodyDenied(
      PersonalVaultCustodyGuard.PersonalVaultCustodyException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", ex.code(), "detail", Objects.toString(ex.detail(), "")));
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
