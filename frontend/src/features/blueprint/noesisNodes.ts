// Noesis knowledge-brief node, contributed by the Noesis Brief plugin.
// Fetches the daily brief (news, economics, tech, web3, and new research
// publications) from a Noesis instance as cited Markdown — mirrored by the
// backend interpreter case. Pair with On Schedule and Create Note to file
// the brief as a linked, taggable note every morning.

import { DataTypes, NodeDescriptor } from './nodeModel';

export const NOESIS_NODES: NodeDescriptor[] = [
  {
    type: 'action.noesis.brief',
    version: 1,
    category: 'action',
    title: 'Noesis Daily Brief',
    description:
      'Fetches the daily knowledge brief from a Noesis instance (noesis-kb-v1): per-domain ' +
      'changes with corroboration and contested claims, plus a New-publications section for ' +
      'research domains — as Markdown with every line cited. Domains is a comma-separated ' +
      'subset (empty = all); Since is an ISO-8601 UTC floor (empty = last 24h). The instance ' +
      'URL is backend config (NOESIS_BRIEF_URL). Unreachable Noesis yields status ' +
      '"unavailable" and empty content — the flow continues.',
    execIn: true,
    execOut: ['then'],
    inputs: [
      { id: 'domains', name: 'Domains', type: DataTypes.String },
      { id: 'since', name: 'Since', type: DataTypes.String },
    ],
    outputs: [
      { id: 'title', name: 'Title', type: DataTypes.String },
      { id: 'markdown', name: 'Markdown', type: DataTypes.String },
      { id: 'status', name: 'Status', type: DataTypes.String },
      { id: 'itemCount', name: 'Items', type: DataTypes.String },
    ],
    capability: 'network:noesis',
  },
];

/**
 * Personal Harness pack nodes (MODULO-04), executed by the backend's PersonalHarnessNodes.
 * Triage asks Noesis about a captured note and writes a brief whose findings cite numbered
 * sources; Follow-up proposes up to three follow-ups in the Approvals inbox.
 */
export const HARNESS_NODES: NodeDescriptor[] = [
  {
    type: 'action.harness.triage',
    version: 1,
    category: 'action',
    title: 'Triage Capture with Noesis',
    description:
      'Asks Noesis (config "domain", a public KB domain) about the note, saves a "Brief:" note in ' +
      'which every finding cites its sources, and tags the capture #triaged. Without an answer ' +
      'nothing is tagged, so the next save retries. With mode "praxis" (and "executor") it submits ' +
      'a triage task to Praxis instead; effects it stages wait for a signed decision in the inbox.',
    execIn: true,
    execOut: ['then'],
    inputs: [{ id: 'note', name: 'Note', type: DataTypes.Note }],
    outputs: [
      { id: 'note', name: 'Capture', type: DataTypes.Note },
      { id: 'brief', name: 'Brief', type: DataTypes.Note },
      { id: 'snapshot', name: 'Evidence', type: DataTypes.Any },
      { id: 'status', name: 'Status', type: DataTypes.String },
    ],
    capability: 'network:noesis',
  },
  {
    type: 'action.harness.followup',
    version: 1,
    category: 'action',
    title: 'Propose Follow-ups',
    description:
      'Proposes up to three follow-up notes from the triage findings in the Approvals inbox. ' +
      'Nothing is created until you apply a proposal.',
    execIn: true,
    execOut: ['then'],
    inputs: [
      { id: 'note', name: 'Capture', type: DataTypes.Note },
      { id: 'brief', name: 'Brief', type: DataTypes.Note },
      { id: 'snapshot', name: 'Evidence', type: DataTypes.Any },
    ],
    outputs: [{ id: 'proposals', name: 'Proposals', type: DataTypes.String }],
    capability: 'notes:write',
  },
];

