package com.modulo.blueprint.execution;

/** Not once Blueprints are frozen: the old runs are compared with those in Praxis and exported before they go. */
@org.springframework.stereotype.Component
@org.springframework.context.annotation.Profile("!test")
@org.springframework.boot.autoconfigure.condition.ConditionalOnExpression(
    "${modulo.workflow.retention.enabled:true} and ${modulo.legacy-blueprints:true}")
public class WorkflowRetention {
  private final WorkflowOperationsService operations;

  public WorkflowRetention(WorkflowOperationsService operations) {
    this.operations = operations;
  }

  @org.springframework.scheduling.annotation.Scheduled(
      fixedDelayString = "${modulo.workflow.retention.interval-ms:3600000}")
  public void prune() {
    operations.prune();
  }
}
