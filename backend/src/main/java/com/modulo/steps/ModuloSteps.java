package com.modulo.steps;

import com.modulo.blockchain.BlockchainService;
import com.modulo.integrations.noesis.NoesisBriefService;
import com.modulo.integrations.vies.ViesService;
import com.modulo.note.NoteService;
import com.modulo.tag.TagService;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;

/**
 * Single things Modulo does with the data of the signed-in user when a workflow asks for them. There is no graph
 * here and no order: Praxis runs the workflow and sends the commands (PraxisCommands).
 */
@Service
public class ModuloSteps {
  /** What the steps work with. */
  record Services(NoteService noteService, TagService tagService, BlockchainService blockchainService,
      ViesService viesService, NoesisBriefService noesisBriefService) {}

  public static final Set<String> KNOWN = Set.of("action.note.create", "action.tag.add", "action.note.anchor", "action.noesis.brief",
      "action.audit.reaudit", "action.audit.digest", "action.tax.deadline.reminder", "action.invoice.chase", "action.vies.check");

  private final NoteSteps notes;
  private final AuditSteps audit;
  private final BookkeepingSteps bookkeeping;
  private final ServiceSteps services;

  public ModuloSteps(NoteService noteService, TagService tagService, BlockchainService blockchainService, ViesService viesService,
      NoesisBriefService noesisBriefService) {
    var shared = new Services(noteService, tagService, blockchainService, viesService, noesisBriefService);
    this.notes = new NoteSteps(shared);
    this.audit = new AuditSteps(shared);
    this.bookkeeping = new BookkeepingSteps(shared);
    this.services = new ServiceSteps(shared);
  }

  public Map<String, Object> run(String type, Map<String, Object> config, Map<String, Object> inputs) {
    return switch (type) {
      case "action.note.create" -> notes.createNote(inputs);
      case "action.tag.add" -> notes.addTag(inputs);
      case "action.note.anchor" -> services.anchorNote(inputs);
      case "action.noesis.brief" -> services.noesisBrief(inputs);
      case "action.audit.reaudit" -> audit.reaudit(inputs);
      case "action.audit.digest" -> audit.digest(inputs);
      case "action.tax.deadline.reminder" -> bookkeeping.deadlineReminder(config);
      case "action.invoice.chase" -> bookkeeping.chaseInvoices();
      case "action.vies.check" -> bookkeeping.viesCheck(inputs);
      default -> throw new UnsupportedOperationException("Unknown step: " + type);
    };
  }
}
