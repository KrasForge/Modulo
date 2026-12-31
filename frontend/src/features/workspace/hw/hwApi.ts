import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { TaskEnclave } from '../../praxis/praxisApi';
import type { Relation } from '../swe/schedule';
import type { Clause } from '../swe/sweApi';

/** Client of /api/hw-governance. Names are those of the database. */
export interface HwSystem { system_id: string; name: string; repo: string; revision: string; target: string; start_on: string; promised_on: string | null }
export const BLOCK_KINDS = { system: 'System', board: 'Board', analog_power: 'Analog & power', digital_rtl: 'Digital RTL', fpga_die: 'FPGA or die', firmware_pac: 'Firmware', mechanical: 'Mechanical' } as const;
export const STAGE_GATES = { SRR: 'SRR', PDR: 'PDR', CDR_FROZEN: 'CDR frozen', FAB_RELEASED: 'Released to fab', BRINGUP_TRR: 'Bring-up', PRR_DONE: 'PRR done' } as const;
export interface Budget { metric: string; unit: string; allocated: number | null; estimated: number | null; measured: number | null; hard_max: number | null }
export interface Block {
  block_id: string; parent_id: string | null; code: string; name: string; block_kind: keyof typeof BLOCK_KINDS; stage_gate: keyof typeof STAGE_GATES; voltage_domain: string; clock_domain: string;
  rdl_or_sheet_path: string; pin_budget: number | null; address_base: number | null; address_size: number | null; clauses_json: Clause[]; tpm_budgets_json: Budget[];
}
export type Outcome = 'pass' | 'fail' | 'open';
export interface Step {
  kind: string; name: string; unit?: string; expected?: number | null; tolerance_pct?: number; limit?: 'around' | 'at_most' | 'at_least'; observed?: number | null;
  expected_text?: string; observed_text?: string; instrument_id?: string; /** Written by the server. */ outcome?: Outcome;
}
export interface BenchRun { run_id: string; revision: string; serial: string; steps_json: Step[]; result: Outcome; notes: string; started_at: string }
export const SEVERITIES = { critical_respin: 'Needs a new board', bodge_workable: 'Bodge works', silk_minor: 'Minor' } as const;
export interface HwErratum {
  erratum_id: string; board: string; found_in_rev: string; target_fix_rev: string; severity: keyof typeof SEVERITIES; title: string; bench_bodge_notes: string; fix_verified_in_cad: boolean; linked_bench_run_id: string | null;
}
export interface Dfmea {
  dfmea_id: string; block_id: string | null; failure_mode: string; failure_effect: string; severity_1_10: number; occurrence_1_10: number; detection_1_10: number; rpn_score: number;
  design_mitigation: string; verification_test_ref: string; status: 'open' | 'mitigated_verified' | 'waived_signed';
}
export interface HwTask { task_id: string; title: string; task_kind: 'work' | 'fab' | 'distributor' | 'shipping'; optimistic_days: number; likely_days: number; pessimistic_days: number; done_on: string | null }
export interface HwLink { link_id: string; predecessor_id: string; successor_id: string; relation_type: Relation; lag_days: number }
export type EvidenceKind = 'erc' | 'drc' | 'netlist' | 'bom' | 'timing' | 'formal' | 'lint' | 'physical' | 'physics' | 'rdl' | 'regmap' | 'rtl' | 'capture' | 'simulation' | 'audio' | 'dsp';
export interface Evidence<S = Record<string, unknown>> { evidence_id: string; block_id: string | null; revision: string; kind: EvidenceKind; name: string; sha256: string; tool: string; result: 'pass' | 'warn' | 'fail' | 'none'; summary: S; created_at: string }
export type Gate = 'SRR' | 'PDR' | 'CDR' | 'GERBER_FREEZE' | 'PRR';
export interface GateReview { review_id: string; revision: string; gate: Gate; package_sha256: string; package_json: Record<string, unknown>; waivers_json: Record<string, string>; receipt_json: { keyId: string } | null; decided_at: string }
export const INSTRUMENT_KINDS = { oscilloscope: 'Oscilloscope', logic_analyzer: 'Logic analyser', multimeter: 'Multimeter', power_supply: 'Power supply', generator: 'Generator', analyzer: 'Analyser', esd: 'ESD protection', oven: 'Oven', other: 'Other' } as const;
export interface Instrument { instrument_id: string; name: string; kind: keyof typeof INSTRUMENT_KINDS; serial: string; interval_days: number | null; notes: string }
export interface InstrumentCheck { check_id: string; instrument_id: string; checked_on: string; kind: 'calibration' | 'esd' | 'bake'; passed: boolean; note: string }
interface Always { systems: HwSystem[]; instruments: Instrument[]; checks: InstrumentCheck[] }
export interface HwBoard extends Always { blocks: Block[]; runs: BenchRun[]; errata: HwErratum[]; dfmea: Dfmea[]; tasks: HwTask[]; links: HwLink[]; reviews: GateReview[]; evidence: Evidence[] }

export interface EdgeChannel { name: string; digital: true; first: 0 | 1; edges: number[]; cut: boolean }
export interface AnalogChannel { name: string; digital: false; min: number; max: number; mean: number; rms: number; ripple: number; /** Middle of the column in seconds, lowest and highest value. */ columns: [number, number, number][] }
export type Channel = EdgeChannel | AnalogChannel;
export interface Capture { samples: number; start_s: number; length_s: number; channels: Channel[] }

export type HwTable = 'blocks' | 'runs' | 'errata' | 'dfmea' | 'tasks' | 'links' | 'instruments' | 'checks';

const MESSAGES: Record<string, string> = {
  CUSTODY_EGRESS_DENIED: 'This system is under a PDK agreement. Its work never leaves the enclave, so no cloud agent can take it.', wrong_enclave: 'The run has to stay in the enclave of the system.',
  not_found: 'This is no longer there.', parent_cycle: 'A block cannot lie below itself.', schedule_cycle: 'This link would close a circle in the schedule.', report_too_large: 'The file is larger than 24 MB.',
  revision_frozen: 'This revision went to the fab. Layout reports for a new board belong to a new revision.', unknown_kind: 'This kind of report is not known.',
};
const RULES: Record<string, string> = {
  hw_system_name: 'Another system has this name.', hw_systems_repo_check: 'Name a repository as owner/name.', hw_block_code: 'Another block has this code.', hw_pbs_blocks_code_check: 'A code has capital letters, digits, dots and hyphens.',
  hw_dfmea_closed_with_proof: 'Name the test that verified the mitigation before you close this.', hw_link_pair: 'These two are linked already.', hw_link_not_itself: 'Nothing can wait for itself.',
  hw_block_whole_aperture: 'An address aperture needs a start and a size.', hw_bench_runs_serial_check: 'A serial number has letters, digits, dots and hyphens.',
};
const REASONS: Record<string, string> = {
  not_json: 'It is no JSON.', empty: 'It is empty.', not_text: 'It is no text file.', severities_left_out: 'It leaves out warnings or exclusions. Run the check with every severity.', no_schematic_parity: 'It leaves out the comparison with the schematic.',
  no_reference_column: 'It has no column with the references.', no_samples: 'It has no samples.', rows_of_different_length: 'Its rows have different lengths.', time_goes_back: 'Its time goes back.', no_time: 'Its first column is no time, and it names no sample rate.',
  not_a_wav_file: 'It is no WAV file.', recording_too_short: 'The recording is too short to measure.', silence: 'The recording is silent.', no_kernel_or_no_figure: 'It needs a kernel and at least one figure.', no_finished_sby_task: 'It has no finished SymbiYosys task.',
  not_a_yosys_or_verilator_log: 'It is no log of Yosys or Verilator.', no_timing_and_no_utilization: 'It has neither timing nor utilisation.', not_a_kicad_xml_netlist: 'It is no KiCad netlist in XML.', no_drc_or_lvs_count: 'It counts no DRC or LVS errors.',
};

export class HwError extends Error {
  constructor(public readonly code: string, public readonly details: Record<string, unknown> = {}) {
    super(code === 'invalid_record' ? RULES[String(details.rule)] ?? 'Check what you entered.'
      : code === 'report_unreadable' ? `The file was not taken. ${REASONS[String(details.reason)] ?? `It could not be read (${String(details.reason).replaceAll('_', ' ')}).`}` : MESSAGES[code] ?? 'The server could not do this.');
  }
}

export async function call<T>(path: string, query: Record<string, string | undefined>, method = 'GET', body?: unknown): Promise<T> {
  const params = new URLSearchParams(Object.entries(query).filter((one): one is [string, string] => Boolean(one[1])));
  const file = body instanceof Blob;
  const answer = await authenticatedRequest(`/api/hw-governance${path}?${params}`, {
    method, headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': file ? 'application/octet-stream' : 'application/json' }) }, ...(body !== undefined && { body: file ? body : JSON.stringify(body) }),
  });
  if (!answer.ok) {
    const said = await answer.json().catch(() => ({})) as Record<string, unknown>;
    throw new HwError(typeof said.code === 'string' ? said.code : `http_${answer.status}`, said);
  }
  return (answer.status === 204 ? undefined : await answer.json()) as T;
}

export const hwApi = {
  board: (enclave: TaskEnclave, system?: string) => call<Always & Partial<HwBoard>>('/board', { enclave, system }),
  saveSystem: (enclave: TaskEnclave, id: string, body: Partial<HwSystem>) => call<HwSystem>(`/systems/${id}`, { enclave }, 'PUT', body),
  deleteSystem: (enclave: TaskEnclave, id: string) => call<void>(`/systems/${id}`, { enclave }, 'DELETE'),
  save: (enclave: TaskEnclave, system: string | undefined, table: HwTable, id: string, body: unknown) => call<unknown>(`/records/${table}/${id}`, { enclave, system }, 'PUT', body),
  remove: (enclave: TaskEnclave, table: HwTable | 'evidence', id: string) => call<void>(`/records/${table}/${id}`, { enclave }, 'DELETE'),
  upload: (enclave: TaskEnclave, system: string, revision: string, kind: EvidenceKind, file: File, block?: string) =>
    call<Evidence>('/evidence', { enclave, system, revision, kind, name: file.name, block }, 'POST', new Blob([file])),
  evidence: <S,>(enclave: TaskEnclave, id: string) => call<Evidence<S>>(`/evidence/${id}`, { enclave }),
};
