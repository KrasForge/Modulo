import { webcrypto } from 'node:crypto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NoesisIntakeView } from '../NoesisIntakeView';

const mock = vi.hoisted(() => ({
  call: vi.fn(),
  preflight: vi.fn(),
  set: vi.fn(),
  retry: vi.fn(),
  state: vi.fn(),
  pendingValue: undefined as { namespace: string; request?: Record<string, unknown> } | undefined,
}));
vi.mock('../noesisIntakeApi', () => ({ intakeCall: mock.call, intakePreflight: mock.preflight }));
vi.mock('../../../useLifeCollection', () => ({ useLifeCollection: () => [{ version: 1, records: [], occurrenceCompletions: [] }, () => true] }));
vi.mock('../../PluginProvider', () => ({ usePlugins: () => ({ state: mock.state }), useOptionalPlugins: () => null }));
vi.mock('../../usePluginState', () => ({
  usePluginState: (_plugin: string, key: string) => ({
    value: key === 'research.pending' && mock.pendingValue
      ? mock.pendingValue : { namespace: 'research' }, ready: true, set: mock.set,
    retry: mock.retry,
    error: undefined,
  }),
}));

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  window.localStorage.clear();
  mock.call.mockReset(); mock.preflight.mockReset(); mock.set.mockReset();
  mock.retry.mockReset(); mock.state.mockReset();
  mock.pendingValue = undefined;
  mock.preflight.mockResolvedValue({ available: true });
  mock.set.mockResolvedValue(undefined);
  mock.retry.mockResolvedValue(undefined);
  mock.call.mockImplementation(async (tool: string) => {
    if (tool === 'list_intake_feed_inbox') return {
      remaining_unprocessed: 1,
      items: [{ item_id: 'feed:one', title: 'A source', original_url: 'https://example.org/a',
        source_version: 2, decision: null, read_at_ms: null }],
    };
    if (tool === 'start_awareness_from_inbox') return {
      session_id: 'intake:today', mode: 'Awareness', status: 'active', revision: 1,
      duration_minutes: 15, inputs: { feed_item_ids: ['feed:one'] }, data: {},
    };
    if (tool === 'triage_awareness_item') return {
      session_id: 'intake:today', mode: 'Awareness', status: 'active', revision: 2,
      duration_minutes: 15, inputs: { feed_item_ids: ['feed:one'] },
      data: { decisions: { 'feed:one': 'discard' } },
    };
    return {};
  });
});

it('replays a saved research start after reload without minting a new request key', async () => {
  const request = { namespace: 'research', request_key: 'modulo-research-saved',
    questions: ['What changed?'], success_criteria: ['List known and unknown causes'],
    scope: { domains: [], namespaces: ['research'] },
    budget: { requests: 5, tokens: 10000, usd_micros: 0 },
    origin: { session_id: 'intake:explore', reason: 'Saved Exploration source selected for research' },
    references: [{ kind: 'exploration_source', id: 'explore:one', namespace: 'research',
      version: 1, locator: { url: 'https://example.org/source' } }],
  };
  mock.pendingValue = { namespace: 'research', request };
  mock.call.mockImplementation(async (tool: string) => {
    if (tool === 'list_intake_feed_inbox') return { remaining_unprocessed: 0, items: [] };
    if (tool === 'start_intake_research_topic') return {
      project: { project_id: 'project:one', revision: 1 },
      session: { session_id: 'intake:research', mode: 'Deep Research', status: 'active',
        revision: 1, duration_minutes: 120, inputs: { research_project_id: 'project:one' }, data: {} },
    };
    if (tool === 'inspect_research_project') return {
      project_id: 'project:one', revision: 1, status: 'active',
      questions: ['What changed?'], success_criteria: ['List known and unknown causes'],
      budget: request.budget, spent: { requests: 0, tokens: 0, usd_micros: 0 },
    };
    return {};
  });
  render(<NoesisIntakeView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry pending research start' }));
  await waitFor(() => expect(mock.call).toHaveBeenCalledWith('start_intake_research_topic', request));
  await waitFor(() => expect(mock.set).toHaveBeenCalledWith(
    { namespace: 'research', lastSessionId: 'intake:research' }));
  await waitFor(() => expect(mock.set).toHaveBeenCalledWith({ namespace: 'research' }));
});

it('requests scoped readiness and presents unresolved mode blockers separately from access', async () => {
  mock.preflight.mockResolvedValue({ available: true, readiness: {
    source_mode: 'unknown_live_or_fixture', enabled_feed_subscription_count: 0,
    modes: [{ mode: 'Maintenance', native_start_possible: true,
      complete_journey_ready: false, blockers: ['Dependency impact pending'] }],
  } });
  render(<NoesisIntakeView />);
  fireEvent.click(screen.getByRole('button', { name: 'Setup' }));
  const summary = await screen.findByText('Noesis readiness for research');
  expect(mock.preflight).toHaveBeenCalledWith('research');
  fireEvent.click(summary);
  expect(screen.getByText(/Dependency impact pending/)).toBeInTheDocument();
  expect(screen.getByText(/Full journey pending/)).toBeInTheDocument();
});

it('previews and imports browser-local Modulo intake without deleting it', async () => {
  const raw = JSON.stringify({ version: 1, items: [{ id: 'old-1', title: 'Saved locally' }] });
  window.localStorage.setItem('modulo-information-intake-v1', raw);
  const records = new Map<string, { key: string; value: Record<string, unknown>; pending: boolean; deleted: boolean }>();
  const client = {
    get: (key: string) => records.get(key),
    refreshAll: vi.fn(async () => undefined),
    create: vi.fn(async (key: string, value: Record<string, unknown>) => {
      records.set(key, { key, value, pending: true, deleted: false });
    }),
    set: vi.fn(),
    delete: vi.fn(async (key: string) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, value: null as unknown as Record<string, unknown>,
        pending: true, deleted: true });
    }),
    synchronize: vi.fn(async () => {
      for (const record of records.values()) record.pending = false;
    }),
  };
  mock.state.mockResolvedValue(client);
  render(<NoesisIntakeView />);
  fireEvent.click(screen.getByRole('button', { name: 'Setup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview local intake' }));
  expect(await screen.findByText('1 records · 1 to add · 0 already present')).toBeInTheDocument();
  expect(client.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Import into plugin state' }));
  await waitFor(() => expect(client.create).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/1 confirmed, 0 queued, 0 conflicts/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo unchanged import' }));
  await waitFor(() => expect(client.delete).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/Undo queued 0 deletions/)).toBeInTheDocument();
  expect(window.localStorage.getItem('modulo-information-intake-v1')).toBe(raw);
});

it('prefills an Exploration from a Daily Briefing story link', async () => {
  window.history.replaceState(null, '', '/app/information-intake?explore=https%3A%2F%2Fexample.org%2Fstory&title=Climate+story');
  render(<NoesisIntakeView />);
  expect(await screen.findByDisplayValue('Climate story')).toBeInTheDocument();
  expect(window.location.search).toBe('');
});

it('runs Exploration capture, related reading, and follow from the plugin', async () => {
  let notesSaved = false;
  let sourceStatus = 'current';
  const visit = { source_id: `explore:${'a'.repeat(32)}`, url: 'https://example.org/climate',
    title: 'Climate adaptation', version: 1, saved: true, note: 'Interesting' };
  const suggestion = { suggestion_id: `explore-related:${'b'.repeat(32)}`, method: 'lexical_overlap_v1',
    cross_domain: true, shared_terms: ['climate', 'adaptation'],
    anchor: { title: visit.title, reference: { kind: 'exploration_source', id: visit.source_id,
      namespace: 'research', version: 1, locator: { url: visit.url } } },
    candidate: { source_id: `explore:${'c'.repeat(32)}`, title: 'Adaptation methods',
      url: 'https://example.net/adaptation', reference: { kind: 'exploration_source',
        id: `explore:${'c'.repeat(32)}`, namespace: 'research', version: 1,
        locator: { url: 'https://example.net/adaptation' } } },
  };
  mock.call.mockImplementation(async (tool: string) => {
    if (tool === 'list_intake_feed_inbox') return { remaining_unprocessed: 0, items: [] };
    if (tool === 'start_intake_research_topic') return {
      project: { project_id: 'project:research', revision: 1 },
      session: { session_id: 'intake:research', mode: 'Deep Research', status: 'active',
        revision: 1, duration_minutes: 120,
        inputs: { research_project_id: 'project:research' }, data: {} },
    };
    if (tool === 'inspect_research_project') return {
      project_id: 'project:research', revision: 1, status: 'active',
      questions: ['Which adaptation methods work?'],
      success_criteria: ['Identify supported methods', 'List unresolved risks'],
      budget: { requests: 5, tokens: 10000, usd_micros: 0 },
      spent: { requests: 0, tokens: 0, usd_micros: 0 },
      links: [{ kind: 'intake_source', id: visit.source_id, namespace: 'research', revision: 1 }],
      reference_availability: [{ kind: 'intake_source', id: visit.source_id,
        status: sourceStatus, revision_verified: true }],
    };
    if (tool === 'start_intake_mode') return { session_id: 'intake:explore', mode: 'Exploration',
      status: 'active', revision: 1, duration_minutes: 90, remaining_minutes: 90,
      inputs: {}, data: {}, unmet_completion_checks: ['timebox_or_escalation'] };
    if (tool === 'capture_exploration_page') return { session_id: 'intake:explore', mode: 'Exploration',
      status: 'active', revision: 2, duration_minutes: 90, remaining_minutes: 88,
      inputs: {}, data: { trail: [visit] }, unmet_completion_checks: ['timebox_or_escalation'] };
    if (tool === 'suggest_exploration_sources') return { suggestions: [suggestion] };
    if (tool === 'inspect_exploration_source') return { version: 1,
      annotations: notesSaved ? [{ body: 'Check the method', source_version: 1 }] : [] };
    if (tool === 'annotate_exploration_source') { notesSaved = true; return {}; }
    if (tool === 'decide_exploration_suggestion') return { session_id: 'intake:explore', mode: 'Exploration',
      status: 'active', revision: 3, duration_minutes: 90, remaining_minutes: 87,
      inputs: {}, data: { trail: [visit, { ...visit, source_id: suggestion.candidate.source_id,
        title: suggestion.candidate.title, url: suggestion.candidate.url }] },
      unmet_completion_checks: ['timebox_or_escalation'] };
    return {};
  });
  render(<NoesisIntakeView />);
  fireEvent.click(screen.getByRole('button', { name: 'Start Exploration' }));
  expect(await screen.findByText('Exploration trail')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Page URL'), { target: { value: visit.url } });
  const exploration = screen.getByText('Exploration trail').closest('section');
  expect(exploration).not.toBeNull();
  fireEvent.change(within(exploration!).getByLabelText('Title'), { target: { value: visit.title } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to trail' }));
  await waitFor(() => expect(mock.call).toHaveBeenCalledWith('capture_exploration_page',
    expect.objectContaining({ url: visit.url, expected_revision: 1 })));
  expect((await screen.findAllByText('Climate adaptation')).length).toBeGreaterThan(0);
  expect(screen.getByRole('region', { name: 'Wrap up' })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Follow and save' }));
  await waitFor(() => expect(mock.call).toHaveBeenCalledWith('decide_exploration_suggestion',
    expect.objectContaining({ suggestion_id: suggestion.suggestion_id,
      decision: 'follow', expected_revision: 2, expected_candidate_version: 1 })));
  // Selecting a trail page opens its notes and actions beside the trail.
  fireEvent.click(screen.getAllByRole('button', { name: /^Climate adaptation/ })[0]);
  fireEvent.change(await screen.findByLabelText('Add a source note'),
    { target: { value: 'Check the method' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  await waitFor(() => expect(mock.call).toHaveBeenCalledWith('annotate_exploration_source',
    expect.objectContaining({ source_id: visit.source_id, body: 'Check the method' })));
  fireEvent.click(screen.getByRole('button', { name: 'Research this source' }));
  expect(mock.call).not.toHaveBeenCalledWith('start_intake_research_topic', expect.anything());
  fireEvent.change(screen.getByLabelText('Research question'),
    { target: { value: 'Which adaptation methods work?' } });
  fireEvent.change(screen.getByLabelText('Definition of Done'),
    { target: { value: 'Identify supported methods\nList unresolved risks' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start topic and project' }));
  await waitFor(() => expect(mock.call).toHaveBeenCalledWith('start_intake_research_topic',
    expect.objectContaining({ questions: ['Which adaptation methods work?'],
      success_criteria: ['Identify supported methods', 'List unresolved risks'],
      scope: { namespaces: ['research'], domains: [] },
      budget: { requests: 5, tokens: 10000, usd_micros: 0 },
      origin: { session_id: 'intake:explore',
      reason: 'Saved Exploration source selected for research' },
    references: [expect.objectContaining({ id: visit.source_id, version: 1 })] })));
  expect(mock.retry).toHaveBeenCalled();
  expect(await screen.findByText('Deep Research topic')).toBeInTheDocument();
  expect(mock.call).toHaveBeenCalledWith('inspect_research_project',
    { namespace: 'research', project_id: 'project:research' });
  expect(await screen.findByText('Pinned intake sources')).toBeInTheDocument();
  expect(screen.getByText(`${visit.source_id} · revision 1 · current`)).toBeInTheDocument();
  sourceStatus = 'superseded';
  fireEvent.click(screen.getByRole('button', { name: 'Refresh project status' }));
  expect(await screen.findByText(`${visit.source_id} · revision 1 · superseded`)).toBeInTheDocument();
});

it('shows signed-in migrated Research Workflow records without a local browser copy', async () => {
  const client = {
    refreshAll: vi.fn(async () => undefined),
    list: vi.fn(() => [
      { key: 'legacy.items.a', schemaId: 'modulo.intake.legacy-record', deleted: false,
        value: { collection: 'items', legacyId: 'old-1',
          payload: { id: 'old-1', title: 'Saved on first device', userNote: 'Preserved' } } },
      { key: 'legacy.projects.b', schemaId: 'modulo.intake.legacy-record', deleted: false,
        value: { collection: 'projects', legacyId: 'project-1',
          payload: { id: 'project-1', title: 'Research topic' } } },
      { key: 'legacy.items.deleted', schemaId: 'modulo.intake.legacy-record', deleted: true,
        value: { collection: 'items', legacyId: 'deleted', payload: { title: 'Do not show' } } },
      { key: 'legacy.items.pending', schemaId: 'modulo.intake.legacy-record', deleted: false,
        pending: true, value: { collection: 'items', legacyId: 'pending',
          payload: { title: 'Not yet synced' } } },
      { key: 'preferences', schemaId: 'modulo.intake.preferences', deleted: false,
        value: { namespace: 'research' } },
    ]),
  };
  mock.state.mockResolvedValue(client);
  render(<NoesisIntakeView />);
  expect(window.localStorage.getItem('modulo-information-intake-v1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Setup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Load saved records' }));
  expect(await screen.findByText('2 migrated records available.')).toBeInTheDocument();
  expect(screen.getByText('Saved on first device')).toBeInTheDocument();
  expect(screen.getByText('Research topic')).toBeInTheDocument();
  expect(screen.queryByText('Do not show')).not.toBeInTheDocument();
  expect(screen.queryByText('Not yet synced')).not.toBeInTheDocument();
  expect(client.refreshAll).toHaveBeenCalledOnce();
});

it('branches a new page from the selected one and shows the trail as a tree', async () => {
  const first = { source_id: `explore:${'d'.repeat(32)}`, visit_id: `visit:${'1'.repeat(32)}`, url: 'https://example.org/root',
    title: 'Root page', version: 1, saved: false, visited_at_ms: Date.parse('2027-01-01T00:00:00Z') };
  const second = { ...first, source_id: `explore:${'e'.repeat(32)}`, visit_id: `visit:${'2'.repeat(32)}`, url: 'https://example.org/child', title: 'Child page', from_visit_id: first.visit_id };
  let trail = [first];
  mock.call.mockImplementation(async (tool: string) => {
    if (tool === 'start_intake_mode') return { session_id: 'intake:tree', mode: 'Exploration', status: 'active', revision: 1, duration_minutes: 60, remaining_minutes: 60, inputs: { intent: 'Trees' }, data: {} };
    if (tool === 'capture_exploration_page') { const result = { session_id: 'intake:tree', mode: 'Exploration', status: 'active', revision: trail.length + 1, duration_minutes: 60, remaining_minutes: 59, inputs: { intent: 'Trees' }, data: { trail } }; trail = [first, second]; return result; }
    if (tool === 'inspect_exploration_source') return { version: 1, annotations: [] };
    if (tool === 'suggest_exploration_sources') return { suggestions: [] };
    return {};
  });
  render(<NoesisIntakeView />);
  fireEvent.click(screen.getByRole('button', { name: 'Start Exploration' }));
  fireEvent.change(await screen.findByLabelText('Page URL'), { target: { value: first.url } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to trail' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Root page/ }));
  expect(await screen.findByText(/from “Root page”/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Page URL'), { target: { value: second.url } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to trail' }));
  await waitFor(() => expect(mock.call).toHaveBeenCalledWith('capture_exploration_page',
    expect.objectContaining({ url: second.url, from_visit_id: first.visit_id })));
  const child = (await screen.findByRole('button', { name: /^Child page/ })).closest('li')!;
  expect(child.getAttribute('style')).toContain('padding-left: 1.1rem');
});
