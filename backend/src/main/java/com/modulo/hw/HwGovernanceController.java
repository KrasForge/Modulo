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
  private final AuthenticatedUserService users;

  public HwGovernanceController(HwGovernanceService service, AuthenticatedUserService users) {
    this.service = service;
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

  /** blocks, runs, errata, dfmea, tasks, links, instruments or checks. */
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
}
