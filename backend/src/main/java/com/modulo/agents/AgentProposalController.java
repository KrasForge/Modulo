package com.modulo.agents;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Where agents leave their proposals (MODULO-03). They are decided in the inbox: {@code /api/inbox/reviews}. */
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
}
