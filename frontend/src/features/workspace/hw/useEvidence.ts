import { useSource } from '../swe/useSource';
import { hwApi, type Evidence } from './hwApi';
import type { Hw } from './useHw';

/** A report with its long lists, which the board leaves out. */
export function useEvidence<S>(hw: Hw, id: string | undefined) {
  return useSource(id ? () => hwApi.evidence<S>(hw.choice.enclave, id) as Promise<Evidence<S>> : null, `${hw.choice.enclave} ${id ?? ''}`);
}
/** Everything that changes when a record or a report does. */
export const stampOf = (hw: Hw) => `${hw.choice.enclave} ${hw.system.system_id} ${hw.board.evidence.map((one) => one.evidence_id).join()} ${hw.system.repo}`;
