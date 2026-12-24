package com.modulo.integrations.praxis;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.steps.NoteTagFilter;
import com.modulo.approval.ApprovalService;
import com.modulo.harness.CaptureTriage;
import com.modulo.steps.ModuloSteps;
import com.modulo.events.DomainEvents;
import com.modulo.note.Note;
import com.modulo.note.NoteService;
import com.modulo.user.UserRepository;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.User;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * What a workflow in Praxis may have done in Modulo. A workflow runs in a sandbox without network, so it
 * proposes a message to {@code modulo/commands}; the policy of the host decides, and the message arrives here:
 *
 * <pre>{"format": "modulo.commands.v1", "commands": [
 *   {"id": "brief", "run": "action.noesis.brief", "inputs": {"domains": "tech"}},
 *   {"id": "note", "run": "action.note.create", "inputs": {"content": {"from": "brief", "output": "markdown"}},
 *    "when": [{"from": "brief", "output": "status", "equals": "ok"}]}]}</pre>
 *
 * The commands are a closed list and run in one transaction, each message once. Whose notes they reach is
 * decided by the owner of the process, whom Praxis names, and never by the message.
 */
@Service
public class PraxisCommands {
  static final String FORMAT = "modulo.commands.v1";
  static final String DESTINATION = "modulo/commands";
  static final int MOST = 50;
  /** Whether a note carries a tag; what the tag filter of a Blueprint's trigger did. */
  static final String MATCHES = "note.matches";
  static final Set<String> ALLOWED = Set.of(MATCHES, "action.note.create", "action.tag.add", "action.note.anchor",
      "action.noesis.brief", "action.audit.reaudit", "action.audit.digest", "action.tax.deadline.reminder",
      "action.invoice.chase", "action.vies.check", "action.harness.triage", "action.harness.followup");

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final ObjectProvider<PraxisClient> clients;
  private final ModuloSteps steps;
  private final CaptureTriage captures;
  private final NoteService notes;
  private final UserRepository users;
  private final DomainEvents events;
  private final ObjectMapper json;

  public PraxisCommands(JdbcTemplate jdbc, PlatformTransactionManager manager, ObjectProvider<PraxisClient> clients,
      ModuloSteps steps, CaptureTriage captures, NoteService notes, UserRepository users, DomainEvents events, ObjectMapper json) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(manager);
    this.clients = clients;
    this.steps = steps;
    this.captures = captures;
    this.notes = notes;
    this.users = users;
    this.events = events;
    this.json = json;
  }

  public boolean done(String key) {
    return !jdbc.queryForList("select 1 from praxis_commands where idempotency_key = ?", Integer.class, key).isEmpty();
  }

  /** Everything or nothing; a message that was done before does nothing. */
  public void run(String key, String destination, String process, String text) {
    if (key == null || key.isBlank() || key.length() > 200 || process == null || !process.matches("[A-Za-z0-9._:-]{1,128}")) throw refused("invalid_message");
    if (!DESTINATION.equals(destination)) throw refused("unknown_destination");
    JsonNode commands = parse(text);
    String digest = ApprovalService.hash(text);
    long owner = owner(process).orElseThrow(() -> new PraxisException(403, "unknown_process"));
    transaction.executeWithoutResult(status -> {
      int added = jdbc.update("insert into praxis_commands (idempotency_key, owner_id, process_id, digest) values (?, ?, ?, ?) on conflict do nothing",
          key, owner, process, digest);
      if (added == 0) {
        String known = jdbc.queryForObject("select digest from praxis_commands where idempotency_key = ?", String.class, key);
        if (!digest.equals(known)) throw new PraxisException(409, "key_used_for_something_else");
        return;
      }
      as(owner, () -> execute(commands));
    });
  }

  private JsonNode parse(String text) {
    JsonNode message;
    try {
      message = json.readTree(text == null ? "" : text);
    } catch (JsonProcessingException broken) {
      throw refused("invalid_commands");
    }
    JsonNode commands = message.path("commands");
    if (!FORMAT.equals(message.path("format").asText()) || !commands.isArray() || commands.isEmpty() || commands.size() > MOST) throw refused("invalid_commands");
    Set<String> known = new java.util.HashSet<>();
    for (JsonNode command : commands) {
      if (!ALLOWED.contains(command.path("run").asText())) throw refused("unknown_command");
      // A value or a condition can only come from a command before it, so there is no way to build a loop.
      for (JsonNode input : command.path("inputs")) if (input.has("from") && !known.contains(input.path("from").asText())) throw refused("unknown_reference");
      for (JsonNode condition : command.path("when")) if (!known.contains(condition.path("from").asText())) throw refused("unknown_reference");
      if (!command.path("id").asText().matches("[A-Za-z0-9_-]{1,64}") || !known.add(command.path("id").asText())) throw refused("invalid_commands");
    }
    return commands;
  }

  private void execute(JsonNode commands) {
    Map<String, Map<String, Object>> outputs = new HashMap<>();
    for (JsonNode command : commands) {
      if (!holds(command.path("when"), outputs)) continue;
      Map<String, Object> inputs = new HashMap<>();
      command.path("inputs").properties().forEach(input -> {
        Object value = value(input.getValue(), outputs);
        if (value != null) inputs.put(input.getKey(), value);
      });
      Map<String, Object> config = json.convertValue(command.path("config").isObject() ? command.path("config") : json.createObjectNode(), Map.class);
      String run = command.path("run").asText();
      // Only the search in Noesis moved here. A triage by an agent is a mission of its own.
      if (run.equals("action.harness.triage") && !"noesis".equals(config.getOrDefault("mode", "noesis"))) throw refused("unknown_command");
      outputs.put(command.path("id").asText(), switch (run) {
        case MATCHES -> Map.<String, Object>of("matches", NoteTagFilter.matches((Note) inputs.get("note"), config));
        case "action.harness.triage" -> captures.triage(config, inputs);
        case "action.harness.followup" -> captures.followUp(inputs);
        default -> steps.run(run, config, inputs);
      });
    }
  }

  /** What a command that did not run would have said is unknown: it equals nothing and differs from everything. */
  private boolean holds(JsonNode conditions, Map<String, Map<String, Object>> outputs) {
    for (JsonNode condition : conditions) {
      Object found = outputs.getOrDefault(condition.path("from").asText(), Map.of()).get(condition.path("output").asText());
      boolean same = found != null && json.valueToTree(found).equals(condition.path(condition.has("differs") ? "differs" : "equals"));
      if (same == condition.has("differs")) return false;
    }
    return true;
  }

  private Object value(JsonNode given, Map<String, Map<String, Object>> outputs) {
    if (given.has("from")) return outputs.getOrDefault(given.path("from").asText(), Map.of()).get(given.path("output").asText());
    if (given.has("note_id")) return notes.findById(given.path("note_id").asLong()).orElseThrow(() -> refused("note_not_found"));
    if (!given.isValueNode()) throw refused("invalid_commands");
    return json.convertValue(given, Object.class);
  }

  /** Praxis shows a process to its owner only, so who may see it is who it belongs to. */
  private Optional<Long> owner(String process) {
    var known = jdbc.queryForList("select owner_id from praxis_submissions where process_id = ?", Long.class, process);
    if (!known.isEmpty()) return Optional.of(known.getFirst());
    PraxisClient client = clients.getIfAvailable();
    if (client == null) return Optional.empty();
    for (long owner : jdbc.queryForList("select owner_id from praxis_trigger_owners order by owner_id", Long.class)) {
      try {
        client.inspect(process, PraxisIdentity.of(owner).onBehalfOf());
        return Optional.of(owner);
      } catch (PraxisException other) {
        if (other.status() != 404 && other.status() != 403) throw other;
      }
    }
    return Optional.empty();
  }

  private void as(long owner, Runnable action) {
    var user = users.findById(owner).filter(found -> found.getUsername() != null).orElseThrow(() -> new PraxisException(403, "unknown_process"));
    var previous = SecurityContextHolder.getContext();
    var context = SecurityContextHolder.createEmptyContext();
    context.setAuthentication(new UsernamePasswordAuthenticationToken(new User(user.getUsername(), "", List.of()), null, List.of()));
    SecurityContextHolder.setContext(context);
    try {
      events.quietly(action);
    } finally {
      SecurityContextHolder.setContext(previous);
    }
  }

  private static PraxisException refused(String code) {
    return new PraxisException(422, code);
  }
}
