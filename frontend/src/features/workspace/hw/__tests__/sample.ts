import type { HwBoard, HwSystem } from '../hwApi';

export const SYSTEM: HwSystem = { system_id: '11111111-1111-4111-8111-111111111111', name: 'Radian', repo: 'KrasForge/Radian', revision: 'A', target: 'Artix-7', start_on: '2026-12-01', promised_on: null };
export const emptyBoard = (): HwBoard => ({ systems: [SYSTEM], raid: [], daci: [], postmortems: [], baselines: [], rollup: [], blocks: [], runs: [], errata: [], dfmea: [], tasks: [], links: [], reviews: [], instruments: [], checks: [], evidence: [] });
