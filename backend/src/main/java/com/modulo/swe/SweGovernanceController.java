package com.modulo.swe;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Data of the workbench "Software Engineering". Schedules and forecasts are calculated in the browser from what this returns. */
@RestController
@RequestMapping("/api/swe-governance")
public class SweGovernanceController {
  private final SweGovernanceService service;
  private final AuthenticatedUserService users;

  public SweGovernanceController(SweGovernanceService service, AuthenticatedUserService users) {
    this.service = service;
    this.users = users;
  }

  @GetMapping("/board")
  public JsonNode board(@RequestParam(defaultValue = "internal_eng") String enclave, @RequestParam(required = false) String repo) {
    return service.board(users.requireUserId(), enclave, repo);
  }

  @PutMapping("/packages/{id}")
  public JsonNode savePackage(@PathVariable UUID id, @RequestParam String enclave, @RequestParam String repo, @RequestBody JsonNode body) {
    return service.savePackage(users.requireUserId(), enclave, repo, id, body);
  }

  public record Move(String to, String reason) {}

  @PostMapping("/packages/{id}/move")
  public JsonNode move(@PathVariable UUID id, @RequestParam String enclave, @RequestBody Move move) {
    return service.move(users.requireUserId(), enclave, id, move.to() == null ? "" : move.to(), move.reason());
  }

  @PutMapping("/links/{id}")
  public JsonNode saveLink(@PathVariable UUID id, @RequestParam String enclave, @RequestParam String repo, @RequestBody JsonNode body) {
    return service.saveLink(users.requireUserId(), enclave, repo, id, body);
  }

  /** baselines, raid, daci, postmortems or traces. */
  @PutMapping("/registers/{register}/{id}")
  public JsonNode save(@PathVariable String register, @PathVariable UUID id, @RequestParam String enclave, @RequestParam String repo, @RequestBody JsonNode body) {
    return service.saveRegister(users.requireUserId(), enclave, repo, register, id, body);
  }

  /** One of the registers, or packages or links. */
  @DeleteMapping("/registers/{register}/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void delete(@PathVariable String register, @PathVariable UUID id, @RequestParam String enclave) {
    service.delete(users.requireUserId(), enclave, register, id);
  }

  @GetMapping("/delivery")
  public JsonNode delivery(@RequestParam String enclave, @RequestParam String repo) {
    users.requireUserId();
    return service.delivery(enclave, repo);
  }

  @GetMapping("/checks")
  public Map<String, String> checks(@RequestParam String enclave, @RequestParam String repo, @RequestParam String sha) {
    users.requireUserId();
    return service.checks(enclave, repo, sha);
  }

  @GetMapping("/modules")
  public Object modules(@RequestParam String enclave, @RequestParam String repo, @RequestParam(defaultValue = "") String prefix) {
    users.requireUserId();
    return service.modules(enclave, repo, prefix);
  }

  @GetMapping("/rtm")
  public JsonNode rtm(@RequestParam String enclave, @RequestParam String repo) {
    return service.rtm(users.requireUserId(), enclave, repo);
  }

  public record Confirmation(String key, String note) {}

  @PostMapping("/rtm/confirm")
  public JsonNode confirm(@RequestParam String enclave, @RequestParam String repo, @RequestBody Confirmation body) {
    return service.confirm(users.requireUserId(), enclave, repo, body.key() == null ? "" : body.key(), body.note());
  }

  @GetMapping("/rtm/export")
  public JsonNode export(@RequestParam String enclave, @RequestParam String repo) {
    return service.export(users.requireUserId(), enclave, repo);
  }
}
