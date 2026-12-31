import type { SwePackage } from '../sweApi';

/** A package with the defaults of the database: 30, 60 and 120 minutes. */
export const samplePackage = (more: Partial<SwePackage> = {}): SwePackage => ({
  package_id: 'p1', repo: 'KrasForge/Example', mission_id: null, parent_id: null, wbs_code: '1', title: 'Package', pbs_component_ref: '', story_backbone_step: '', release_slice: 'v1.0',
  preconditions: '', out_of_scope: '', design_note: '', open_questions: [], acceptance_ears_json: [], hill_position_pct: 15, wsjf_business_value: 5, wsjf_time_criticality: 5,
  wsjf_risk_reduction: 5, pert_optimistic_min: 30, pert_likely_min: 60, pert_pessimistic_min: 120, resource: 'agent', expedite: false, milestone: false, change_capsule_id: null,
  pr_number: null, status: 'framing', revision: 1, created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z', ...more,
});
