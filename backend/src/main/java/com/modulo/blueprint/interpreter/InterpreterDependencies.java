package com.modulo.blueprint.interpreter;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.blueprint.BlueprintCapabilityService;
import com.modulo.blueprint.BlueprintNodeRegistry;
import com.modulo.approval.ApprovalService;
import com.modulo.blueprint.execution.WorkflowCheckpointService;
import com.modulo.runs.WorkflowRunService;
import com.modulo.blueprint.execution.WorkflowScheduler;
import com.modulo.blueprint.sandbox.ScriptSandbox;
import com.modulo.plugin.event.PluginEventBus;

/**
 * The collaborators injected into {@link BlueprintInterpreterService}. The
 * interpreter's parts (trigger registration, graph walking, node families) read
 * them at call time. Optional collaborators may return {@code null}.
 */
interface InterpreterDependencies {
    WorkflowCheckpointService checkpoints();
    ApprovalService approvals();
    WorkflowScheduler workflowScheduler();
    WorkflowRunService workflowRuns();
    BlueprintCapabilityService capabilityService();
    PluginEventBus eventBus();
    ScriptSandbox scriptSandbox();
    com.modulo.steps.ModuloSteps steps();
    ObjectMapper objectMapper();
    BlueprintNodeRegistry nodeRegistry();
}
