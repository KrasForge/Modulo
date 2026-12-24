package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.inbox.InboxCards;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * What a person allowed a workflow once, so that it does not ask on every run: its messages to
 * {@code modulo/commands}, and nothing else. Praxis still gets a decision for every message, and that
 * decision says that it comes from a standing permission. Messages to others, questions that a workflow
 * asks on purpose and tasks without a trigger go on waiting for a person.
 */
@Component
public class PraxisStandingPermissions {
  private static final Logger log = LoggerFactory.getLogger(PraxisStandingPermissions.class);
  private final JdbcTemplate jdbc;
  private final PraxisApprovals approvals;
  private final InboxCards cards;

  public PraxisStandingPermissions(JdbcTemplate jdbc, PraxisApprovals approvals, InboxCards cards) {
    this.jdbc = jdbc;
    this.approvals = approvals;
    this.cards = cards;
  }

  /** {@code trigger} as Praxis has it now; {@code digest} is what the person saw. */
  public void set(long owner, JsonNode trigger, String digest, boolean allowed) {
    String id = trigger.path("id").asText();
    if (!allowed) {
      forget(owner, id);
      return;
    }
    if (!digest.matches("[0-9a-f]{64}") || !digest.equals(trigger.path("workflow").path("digest").asText())) throw new PraxisException(409, "workflow_changed", null, null);
    jdbc.update("insert into praxis_standing_permissions (owner_id, trigger_id, workflow_digest) values (?, ?, ?) "
        + "on conflict (owner_id, trigger_id) do update set workflow_digest = excluded.workflow_digest, granted_at = clock_timestamp()", owner, id, digest);
  }

  public void forget(long owner, String trigger) {
    jdbc.update("delete from praxis_standing_permissions where owner_id = ? and trigger_id = ?", owner, trigger);
  }

  public boolean holds(long owner, JsonNode trigger) {
    return !jdbc.queryForList("select 1 from praxis_standing_permissions where owner_id = ? and trigger_id = ? and workflow_digest = ?",
        Integer.class, owner, trigger.path("id").asText(), trigger.path("workflow").path("digest").asText()).isEmpty();
  }

  /** Approves what waits. A trigger that is switched off gives no permission, also not to runs under way. */
  void release(PraxisClient client, PraxisIdentity.Principal who, JsonNode triggers) {
    for (JsonNode trigger : triggers) {
      if (!trigger.path("enabled").asBoolean() || !holds(who.ownerId(), trigger)) continue;
      // One that Praxis refused before is left to a person instead of being sent again and again.
      List<Map<String, Object>> waiting = jdbc.queryForList("""
          select distinct c.external_id, s.process_id from inbox_cards c
            join praxis_submissions s on s.owner_id = c.owner_id and s.process_id = c.payload->>'processId'
            join praxis_trigger_runs r on r.owner_id = s.owner_id and s.idempotency_key like 'graph:%' and r.graph_id = split_part(s.idempotency_key, ':', 2)
          where c.owner_id = ? and c.source = 'praxis' and c.kind = 'effect_release' and c.state = 'OPEN' and r.trigger_id = ?
            and not exists (select 1 from praxis_effect_decisions d where d.owner_id = c.owner_id and d.effect_id = c.external_id and d.status = 'refused')
          """, who.ownerId(), trigger.path("id").asText());
      Set<String> processes = new HashSet<>(), effects = new HashSet<>();
      waiting.forEach(one -> {
        processes.add(one.get("process_id").toString());
        effects.add(one.get("external_id").toString());
      });
      for (String process : processes) {
        try {
          for (JsonNode effect : client.approvals(process, who.onBehalfOf()).path("approvals")) {
            if (effects.contains(effect.path("effect_id").asText()) && allowed(effect)) approve(who, trigger, process, effect);
          }
        } catch (PraxisException refused) {
          log.warn("A permitted message of process {} still waits: {}", process, refused.code());
        }
      }
    }
  }

  private static boolean allowed(JsonNode effect) {
    return effect.path("kind").asText().equals("message_send") && effect.path("target").asText().equals(PraxisCommands.DESTINATION);
  }

  private void approve(PraxisIdentity.Principal who, JsonNode trigger, String process, JsonNode effect) {
    JsonNode workflow = trigger.path("workflow");
    String id = effect.path("effect_id").asText();
    approvals.decide(who, process, id, effect.path("version").asLong(), effect.path("attempt_id").asText(), true,
        "Standing permission, not reviewed one by one: trigger " + trigger.path("name").asText() + ", workflow " + workflow.path("name").asText() + " "
            + workflow.path("version").asText() + " (" + workflow.path("digest").asText() + ")");
    cards.withdraw(who.ownerId(), "praxis", id);
  }
}
