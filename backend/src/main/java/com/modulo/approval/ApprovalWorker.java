package com.modulo.approval;

@org.springframework.stereotype.Component
@org.springframework.context.annotation.Profile("!test")
public class ApprovalWorker {
  private final ApprovalService approvals;
  private final ReportReviews reviews;

  public ApprovalWorker(ApprovalService approvals, ReportReviews reviews) {
    this.approvals = approvals;
    this.reviews = reviews;
  }

  @org.springframework.scheduling.annotation.Scheduled(
      fixedDelayString = "${modulo.approval.poll-ms:5000}")
  public void poll() {
    approvals.sweep();
    reviews.finish();
  }
}
