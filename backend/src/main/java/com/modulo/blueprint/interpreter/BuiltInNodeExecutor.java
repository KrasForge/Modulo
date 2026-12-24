package com.modulo.blueprint.interpreter;

import com.modulo.runs.WorkflowRunService;

import com.modulo.steps.ModuloSteps;
import java.util.Map;

/**
 * Executes the core (built-in) Blueprint node types. Each node family lives in its
 * own class; this class only maps a node type to its implementation.
 */
final class BuiltInNodeExecutor {

    private final InterpreterDependencies deps;
    private final SandboxNodes sandbox;
    private final LogicNodes logic;

    BuiltInNodeExecutor(InterpreterDependencies deps) {
        this.deps = deps;
        this.sandbox = new SandboxNodes(deps);
        this.logic = new LogicNodes(deps);
    }

    NodeResult execute(BlueprintIRGraph.IRNode node, Map<String, Object> inputs, WorkflowRunService.Lease lease) {
        Map<String, Object> config = node.getConfig();
        return switch (node.getType()) {
            // Modulo calls no language model. The migration turns this node into a mission of Techne.
            case "action.ai.summarize" -> throw new IllegalStateException("SUMMARIES_MOVED_TO_TECHNE");
            case "action.code.execute" -> sandbox.executeScript(config, inputs);
            case "action.wasm.execute" -> sandbox.executeWasm(config, inputs);
            case "action.approval.request" -> logic.requestApproval(node, inputs, lease);
            case "logic.approval.wait" -> logic.waitForApproval(inputs);
            case "logic.approval.result" -> logic.approvalResult(inputs, lease);
            case "logic.wait" -> logic.validateWait(config);
            case "logic.branch" -> logic.branch(inputs);
            case "logic.notes.filter" -> logic.filterNotes(inputs);
            default -> {
                if (ModuloSteps.KNOWN.contains(node.getType())) yield new NodeResult(deps.steps().run(node.getType(), config, inputs), "then");
                throw new UnsupportedOperationException("Unknown node type: " + node.getType());
            }
        };
    }
}
