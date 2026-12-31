package com.modulo.hw;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.security.AuthenticatedUserService;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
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

/** Data of the workbenches "Electronics &amp; Silicon" and "Bench Lab &amp; Test Ops". */
@RestController
@RequestMapping("/api/hw-governance")
public class HwGovernanceController {
  private final HwGovernanceService service;
  private final HwGateService gates;
  private final HwDesignService design;
  private final AuthenticatedUserService users;

  public HwGovernanceController(HwGovernanceService service, HwGateService gates, HwDesignService design, AuthenticatedUserService users) {
    this.service = service;
    this.gates = gates;
    this.design = design;
    this.users = users;
  }

  @GetMapping("/board")
  public JsonNode board(@RequestParam(defaultValue = "internal_eng") String enclave, @RequestParam(required = false) UUID system) {
    return service.board(users.requireUserId(), enclave, system);
  }

  @PutMapping("/systems/{id}")
  public JsonNode saveSystem(@PathVariable UUID id, @RequestParam String enclave, @RequestBody JsonNode body) {
    return service.saveSystem(users.requireUserId(), enclave, id, body);
  }

  @DeleteMapping("/systems/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void deleteSystem(@PathVariable UUID id, @RequestParam String enclave) {
    service.deleteSystem(users.requireUserId(), enclave, id);
  }

  /** blocks, runs, errata, dfmea, tasks, links, raid, daci, postmortems, baselines, traces, instruments or checks. */
  @PutMapping("/records/{table}/{id}")
  public JsonNode save(@PathVariable String table, @PathVariable UUID id, @RequestParam String enclave, @RequestParam(required = false) UUID system, @RequestBody JsonNode body) {
    return service.save(users.requireUserId(), enclave, system, table, id, body);
  }

  /** One of the tables above, or evidence. */
  @DeleteMapping("/records/{table}/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void delete(@PathVariable String table, @PathVariable UUID id, @RequestParam String enclave) {
    service.delete(users.requireUserId(), enclave, table, id);
  }

  /** The body is the file as the tool wrote it. */
  @PostMapping(value = "/evidence", consumes = MediaType.APPLICATION_OCTET_STREAM_VALUE)
  public JsonNode upload(@RequestParam String enclave, @RequestParam UUID system, @RequestParam(required = false) UUID block, @RequestParam String revision,
      @RequestParam String kind, @RequestParam String name, @RequestBody byte[] content) {
    return service.upload(users.requireUserId(), enclave, system, block, revision, kind, name, content);
  }

  @GetMapping("/evidence/{id}")
  public JsonNode evidence(@PathVariable UUID id, @RequestParam String enclave) {
    return service.evidence(users.requireUserId(), enclave, id);
  }

  @GetMapping("/gates")
  public JsonNode gates(@RequestParam String enclave, @RequestParam UUID system, @RequestParam String revision) {
    return gates.gates(users.requireUserId(), enclave, system, revision);
  }

  /** The body has what the user looked at, and a reason for each item that is waived. */
  @PostMapping("/gates/{gate}")
  public JsonNode pass(@PathVariable String gate, @RequestParam String enclave, @RequestParam UUID system, @RequestParam String revision, @RequestBody JsonNode body) {
    return gates.pass(users.requireUserId(), enclave, system, revision, gate, body);
  }

  @GetMapping("/rtl")
  public JsonNode rtl(@RequestParam String enclave, @RequestParam UUID system, @RequestParam(required = false) String top) {
    return design.rtl(users.requireUserId(), enclave, system, top);
  }

  @GetMapping("/registers")
  public JsonNode registers(@RequestParam String enclave, @RequestParam UUID system) {
    return design.registers(users.requireUserId(), enclave, system);
  }

  @GetMapping("/htm")
  public JsonNode htm(@RequestParam String enclave, @RequestParam UUID system) {
    return design.htm(users.requireUserId(), enclave, system);
  }

  @PostMapping("/htm/confirm")
  public JsonNode confirm(@RequestParam String enclave, @RequestParam UUID system, @RequestBody JsonNode body) {
    return design.confirm(users.requireUserId(), enclave, system, body.path("key").asText(), body.path("note").asText(null));
  }

  @GetMapping("/htm/export")
  public JsonNode export(@RequestParam String enclave, @RequestParam UUID system) {
    return design.export(users.requireUserId(), enclave, system);
  }
}
