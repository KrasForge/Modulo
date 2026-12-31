import { randomUuid } from './ids';
import { sweApi, type SwePackage } from './sweApi';
import type { Swe } from './useSwe';

const WRITABLE = ['parent_id', 'wbs_code', 'title', 'pbs_component_ref', 'story_backbone_step', 'release_slice', 'preconditions', 'out_of_scope', 'design_note', 'open_questions', 'acceptance_ears_json',
  'hill_position_pct', 'wsjf_business_value', 'wsjf_time_criticality', 'wsjf_risk_reduction', 'pert_optimistic_min', 'pert_likely_min', 'pert_pessimistic_min', 'resource', 'expedite', 'milestone',
  'change_capsule_id', 'pr_number', 'mission_id'] as const satisfies readonly (keyof SwePackage)[];

/** Only what the user changed, so a change from another tab is not undone. */
export const changes = (draft: SwePackage, saved: SwePackage): Partial<SwePackage> =>
  Object.fromEntries(WRITABLE.filter((key) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key])).map((key) => [key, draft[key]]));

/** The next free code below a parent, or at the top. */
export function nextCode(packages: readonly SwePackage[], parent?: SwePackage): string {
  const siblings = packages.filter((one) => one.parent_id === (parent?.package_id ?? null)).map((one) => Number(one.wbs_code.split('.').pop()));
  const used = new Set(packages.map((one) => one.wbs_code));
  for (let next = Math.max(0, ...siblings) + 1; ; next += 1) {
    const code = parent ? `${parent.wbs_code}.${next}` : String(next);
    if (!used.has(code)) return code;
  }
}

export async function addPackage(swe: Swe, parent?: SwePackage): Promise<string | null> {
  const id = randomUuid();
  const body = { wbs_code: nextCode(swe.board.packages, parent), title: 'New package', parent_id: parent?.package_id ?? null, release_slice: parent?.release_slice || swe.choice.release || 'v1.0', pbs_component_ref: parent?.pbs_component_ref ?? '' };
  return await swe.run(() => sweApi.savePackage(swe.scope, id, body)) ? id : null;
}
