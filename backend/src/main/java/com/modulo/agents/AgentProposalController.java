package com.modulo.agents;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Reviewable agent writes for the signed-in owner (MODULO-03); see {@link AgentProposalService}. */
@RestController
@RequestMapping("/api/agent-proposals")
public class AgentProposalController {
  private static final Set<String> STATUSES = Set.of("pending", "applying", "applied", "rejected", "conflict");
  private final AgentProposalService proposals;

  public AgentProposalController(AgentProposalService proposals) {
    this.proposals = proposals;
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  public JsonNode propose(@RequestBody JsonNode body) {
    return proposals.propose(body);
  }

  @GetMapping
  public Map<String, List<JsonNode>> list(@RequestParam(value = "status", required = false) String status) {
    if (status != null && !STATUSES.contains(status)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "PROPOSAL_INVALID_STATUS");
    return Map.of("proposals", proposals.list(status));
  }

  @PostMapping("/{id}/apply")
  public JsonNode apply(@PathVariable String id) {
    return proposals.apply(id);
  }

  @PostMapping("/{id}/reject")
  public JsonNode reject(@PathVariable String id, @RequestBody(required = false) JsonNode body) {
    return proposals.reject(id, body == null ? "" : body.path("reason").asText(""));
  }
}
