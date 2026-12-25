import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildManagedBlock,
  buildWikiSyncInboxCard,
  filterPublicGardenNotes,
  groupNotesIntoKbWikiFolders,
  isCustodyBlockedFromPublicGarden,
  parseWikiPage,
  planKbWikiSync,
  type CompiledWikiPage,
  type ExistingWikiNote,
} from '../kbWikiSync';
import { KbWikiFolderTree, KbWikiSyncPanel, WikiSyncInboxCard } from '../KbWikiSyncPanel';

function makeWikiMarkdown(options: {
  kbId: string;
  kbTitle?: string;
  custodyClass: 'public_reference' | 'topical_corpus' | 'engagement_airgap' | 'owner_private';
  visibility?: string;
  entityId?: string;
  snapshotSha?: string;
  humanNotes: string;
  managedBody: string;
  overrideManagedBlock?: string;
}): string {
  const managed = options.overrideManagedBlock ?? buildManagedBlock('facts', options.managedBody);
  return [
    '---',
    'modulo_schema: noesis.wiki-page.v1',
    `kb_id: ${options.kbId}`,
    ...(options.kbTitle ? [`kb_title: ${options.kbTitle}`] : []),
    `custody_class: ${options.custodyClass}`,
    `kb_snapshot_sha256: ${options.snapshotSha ?? 'a'.repeat(64)}`,
    ...(options.entityId ? [`entity_id: ${options.entityId}`] : []),
    ...(options.visibility ? [`visibility: ${options.visibility}`] : []),
    'decimal_division: "005"',
    '---',
    '# Uniswap v4 PoolManager',
    '',
    '## Operator Notes & Theses',
    options.humanNotes,
    '',
    managed,
    '',
  ].join('\n');
}

describe('kbWikiSync planner & custody visibility gate (ADR-009 / MODULO-214)', () => {
  it('creates 0 revisions when managed SHA-256 is unchanged', () => {
    const facts = '## Verified Relationships\n* Implements [[EIP-1153 Transient Storage]] (`SUPPORTS` · 3 origins)';
    const existingMd = makeWikiMarkdown({
      kbId: 'mev_hooks_2026',
      kbTitle: 'Uniswap v4 Hooks KB',
      custodyClass: 'topical_corpus',
      visibility: 'public_garden',
      entityId: 'ent_01JFX9V4PoolMgr',
      humanNotes: 'My custom thesis linking [[Basanos]] audit pack.',
      managedBody: facts,
    });
    const upstreamMd = makeWikiMarkdown({
      kbId: 'mev_hooks_2026',
      kbTitle: 'Uniswap v4 Hooks KB',
      custodyClass: 'topical_corpus',
      visibility: 'public_garden',
      entityId: 'ent_01JFX9V4PoolMgr',
      humanNotes: '<!-- Human-owned section: never overwritten -->',
      managedBody: facts,
    });

    const plan = planKbWikiSync({
      kbId: 'mev_hooks_2026',
      kbTitle: 'Uniswap v4 Hooks KB',
      custodyClass: 'topical_corpus',
      compiledPages: [{
        slug: 'uniswap-v4-poolmanager',
        title: 'Uniswap v4 PoolManager',
        markdown: upstreamMd,
        kbId: 'mev_hooks_2026',
        custodyClass: 'topical_corpus',
      }],
      existingNotes: [{
        noteId: 42,
        title: 'Uniswap v4 PoolManager',
        markdown: existingMd,
        version: 7,
      }],
    });

    expect(plan.unchanged).toBe(1);
    expect(plan.creates).toBe(0);
    expect(plan.updates).toBe(0);
    expect(plan.conflicts).toBe(0);
    expect(plan.revisionsToCreate).toBe(0);
    expect(plan.pages[0].action).toBe('unchanged');
    expect(plan.pages[0].mergedMarkdown).toBe(existingMd);
    expect(plan.pages[0].diffLines).toEqual([]);
  });

  it('updates managed regions while preserving 100% of human ## Operator Notes & Theses and custom links', () => {
    const oldFacts = '## Verified Relationships\n* Implements [[EIP-1153 Transient Storage]] (`SUPPORTS` · 2 origins)';
    const newFacts = '## Verified Relationships\n* Implements [[EIP-1153 Transient Storage]] (`SUPPORTS` · 3 origins)\n* Exposes [[afterSwap Callback]]';
    const humanProse = 'Check transient-storage lock interactions across custom `afterSwap` delta-returning hooks for [[Basanos]] `pack-eip7702-v4hooks-v1`.\n#my-custom-tag';

    const existingMd = makeWikiMarkdown({
      kbId: 'mev_hooks_2026',
      custodyClass: 'topical_corpus',
      entityId: 'ent_01JFX9V4PoolMgr',
      snapshotSha: '1'.repeat(64),
      humanNotes: humanProse,
      managedBody: oldFacts,
    });
    const upstreamMd = makeWikiMarkdown({
      kbId: 'mev_hooks_2026',
      custodyClass: 'topical_corpus',
      entityId: 'ent_01JFX9V4PoolMgr',
      snapshotSha: '2'.repeat(64),
      humanNotes: '<!-- Placeholder ignored during merge -->',
      managedBody: newFacts,
    });

    const plan = planKbWikiSync({
      kbId: 'mev_hooks_2026',
      kbTitle: 'Uniswap v4 Hooks KB',
      custodyClass: 'topical_corpus',
      compiledPages: [{
        slug: 'uniswap-v4-poolmanager',
        title: 'Uniswap v4 PoolManager',
        markdown: upstreamMd,
        kbId: 'mev_hooks_2026',
        custodyClass: 'topical_corpus',
      }],
      existingNotes: [{
        noteId: 42,
        title: 'Uniswap v4 PoolManager',
        markdown: existingMd,
        version: 7,
      }],
    });

    expect(plan.updates).toBe(1);
    expect(plan.revisionsToCreate).toBe(1);
    const page = plan.pages[0];
    expect(page.action).toBe('update');
    expect(page.humanSectionsPreserved).toBe(true);
    expect(page.expectedVersion).toBe(7);
    expect(page.mergedMarkdown).toContain(humanProse);
    expect(page.mergedMarkdown).toContain('[[afterSwap Callback]]');
    expect(page.mergedMarkdown).toContain(`kb_snapshot_sha256: ${'2'.repeat(64)}`);
    expect(page.mergedMarkdown).not.toContain('Placeholder ignored during merge');
    expect(page.diffLines.some((line) => line.startsWith('+ ') && line.includes('afterSwap Callback'))).toBe(true);
  });

  it('flags a conflict diff card instead of overwriting when a human edited inside a managed block', () => {
    const originalFacts = '## Verified Relationships\n* Implements [[EIP-1153 Transient Storage]]';
    const validBlock = buildManagedBlock('facts', originalFacts);
    // Tamper with content inside the managed fence without updating its sha256 header.
    const tamperedBlock = validBlock.replace('EIP-1153 Transient Storage', 'EIP-1153 EDITED BY HUMAN');

    const existingMd = makeWikiMarkdown({
      kbId: 'mev_hooks_2026',
      custodyClass: 'topical_corpus',
      humanNotes: 'Human thesis stays safe.',
      managedBody: originalFacts,
      overrideManagedBlock: tamperedBlock,
    });
    const upstreamMd = makeWikiMarkdown({
      kbId: 'mev_hooks_2026',
      custodyClass: 'topical_corpus',
      humanNotes: '',
      managedBody: '## Verified Relationships\n* Implements [[EIP-1153 Transient Storage]] · updated',
    });

    const plan = planKbWikiSync({
      kbId: 'mev_hooks_2026',
      custodyClass: 'topical_corpus',
      compiledPages: [{
        slug: 'uniswap-v4-poolmanager',
        title: 'Uniswap v4 PoolManager',
        markdown: upstreamMd,
        kbId: 'mev_hooks_2026',
        custodyClass: 'topical_corpus',
      }],
      existingNotes: [{
        noteId: 42,
        title: 'Uniswap v4 PoolManager',
        markdown: existingMd,
        version: 3,
      }],
    });

    expect(plan.conflicts).toBe(1);
    expect(plan.revisionsToCreate).toBe(0);
    expect(plan.pages[0].action).toBe('conflict');
    expect(plan.pages[0].conflictReasons[0]).toMatch(/modified locally/i);
    expect(plan.pages[0].mergedMarkdown).toBe(existingMd);
    expect(plan.pages[0].diffLines.some((line) => line.includes('EIP-1153 EDITED BY HUMAN'))).toBe(true);
  });

  it('enforces custody visibility gate blocking engagement_airgap and owner_private notes from Public Garden export', () => {
    const airgapMd = makeWikiMarkdown({
      kbId: 'airgap_client_alpha',
      custodyClass: 'engagement_airgap',
      visibility: 'public_garden', // Sabotage attempt: try to mark an airgap KB note public_garden
      humanNotes: 'Client audit notes',
      managedBody: 'Finding 1',
    });
    const ownerPrivateMd = makeWikiMarkdown({
      kbId: 'personal_mail_2026',
      custodyClass: 'owner_private',
      visibility: 'private_vault',
      humanNotes: 'Private tax notes',
      managedBody: 'Record 1',
    });
    const publicRefMd = makeWikiMarkdown({
      kbId: 'main',
      custodyClass: 'public_reference',
      visibility: 'public_garden',
      humanNotes: 'Open spec notes',
      managedBody: 'Public fact',
    });

    // Sync planner forces private_vault + public_garden_blocked: true onto compiled engagement_airgap notes.
    const airgapPlan = planKbWikiSync({
      kbId: 'airgap_client_alpha',
      custodyClass: 'engagement_airgap',
      compiledPages: [{
        slug: 'client-alpha-audit',
        title: 'Client Alpha Audit',
        markdown: airgapMd,
        kbId: 'airgap_client_alpha',
        custodyClass: 'engagement_airgap',
      }],
      existingNotes: [],
    });
    expect(airgapPlan.custodyBlockedFromGarden).toBe(true);
    const parsedAirgap = parseWikiPage(airgapPlan.pages[0].mergedMarkdown);
    expect(parsedAirgap.visibility).toBe('private_vault');
    expect(parsedAirgap.publicGardenBlocked).toBe(true);

    expect(isCustodyBlockedFromPublicGarden({ markdown: airgapMd, visibility: 'public_garden' })).toBe(true);
    expect(isCustodyBlockedFromPublicGarden({ markdown: ownerPrivateMd, visibility: 'public_garden' })).toBe(true);
    expect(isCustodyBlockedFromPublicGarden({ markdown: publicRefMd, visibility: 'public_garden' })).toBe(false);

    const { eligible, blocked } = filterPublicGardenNotes([
      { id: 1, markdown: airgapMd, visibility: 'public_garden' },
      { id: 2, markdown: ownerPrivateMd, visibility: 'public_garden' },
      { id: 3, markdown: publicRefMd, visibility: 'public_garden' },
    ]);
    expect(eligible.map((n) => n.id)).toEqual([3]);
    expect(blocked.map((n) => n.id)).toEqual([1, 2]);
  });
});

describe('KbWikiFolderTree & batch WikiSyncInboxCard UI', () => {
  const sampleNotes: ExistingWikiNote[] = [
    {
      noteId: 101,
      title: 'KB: Uniswap v4 Hooks — Index',
      version: 2,
      markdown: makeWikiMarkdown({
        kbId: 'mev_hooks_2026',
        kbTitle: 'Uniswap v4 Hooks',
        custodyClass: 'topical_corpus',
        visibility: 'public_garden',
        humanNotes: 'Overview',
        managedBody: 'Index body',
      }),
    },
    {
      noteId: 102,
      title: 'Uniswap v4 PoolManager',
      version: 5,
      markdown: makeWikiMarkdown({
        kbId: 'mev_hooks_2026',
        kbTitle: 'Uniswap v4 Hooks',
        custodyClass: 'topical_corpus',
        visibility: 'public_garden',
        entityId: 'ent_poolmgr',
        humanNotes: 'Human thesis',
        managedBody: 'PoolManager facts',
      }),
    },
    {
      noteId: 201,
      title: 'Client Alpha Threat Model',
      version: 1,
      markdown: makeWikiMarkdown({
        kbId: 'airgap_client_alpha',
        kbTitle: 'Client Alpha Audit',
        custodyClass: 'engagement_airgap',
        visibility: 'private_vault',
        entityId: 'ent_alpha',
        humanNotes: 'Confidential',
        managedBody: 'Airgap facts',
      }),
    },
  ];

  it('groups notes into KB-scoped folders with custody and Public Garden blocked badges', () => {
    const folders = groupNotesIntoKbWikiFolders(sampleNotes);
    expect(folders.map((f) => f.kbId)).toEqual(['airgap_client_alpha', 'mev_hooks_2026']);
    expect(folders[0].custodyBlockedFromGarden).toBe(true);
    expect(folders[1].notes.map((n) => n.archetype)).toEqual(['index', 'entity']);

    const onSelect = vi.fn();
    render(<KbWikiFolderTree notes={sampleNotes} selectedNoteId={102} onSelectNote={onSelect} />);

    expect(screen.getByTestId('kb-folder-airgap_client_alpha')).toBeTruthy();
    expect(screen.getByTestId('kb-garden-blocked-airgap_client_alpha')).toHaveTextContent('Public Garden blocked');
    expect(screen.getByTestId('kb-custody-mev_hooks_2026')).toHaveTextContent('topical_corpus');

    fireEvent.click(screen.getByRole('button', { name: 'Uniswap v4 PoolManager' }));
    expect(onSelect).toHaveBeenCalledWith(102);
  });

  it('renders batch wiki_sync Inbox diff card with custody badge, per-page diffs, and approve/reject workflow', async () => {
    const compiledPages: CompiledWikiPage[] = [
      {
        slug: 'client-alpha-threat-model',
        title: 'Client Alpha Threat Model',
        kbId: 'airgap_client_alpha',
        custodyClass: 'engagement_airgap',
        markdown: makeWikiMarkdown({
          kbId: 'airgap_client_alpha',
          kbTitle: 'Client Alpha Audit',
          custodyClass: 'engagement_airgap',
          visibility: 'private_vault',
          entityId: 'ent_alpha',
          humanNotes: '',
          managedBody: 'Airgap facts updated with CVE-2026-9999',
        }),
      },
    ];
    const plan = planKbWikiSync({
      kbId: 'airgap_client_alpha',
      kbTitle: 'Client Alpha Audit',
      custodyClass: 'engagement_airgap',
      compiledPages,
      existingNotes: [sampleNotes[2]],
    });
    const card = buildWikiSyncInboxCard(plan);
    expect(card.kind).toBe('wiki_sync');
    expect(card.payload.custodyBlockedFromGarden).toBe(true);
    expect(card.payload.revisionsToCreate).toBe(1);

    const onApprove = vi.fn();
    const onReject = vi.fn();
    render(<WikiSyncInboxCard card={card} onApprove={onApprove} onReject={onReject} />);

    expect(screen.getByTestId('wiki-sync-custody-badge')).toHaveTextContent('engagement_airgap');
    expect(screen.getByTestId('wiki-sync-revisions-badge')).toHaveTextContent('1 revision');
    expect(screen.getByTestId('wiki-sync-diff-client-alpha-threat-model')).toHaveTextContent('CVE-2026-9999');

    const approveBtn = screen.getByRole('button', { name: 'Approve batch sync' });
    expect(approveBtn).toBeDisabled();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Verified airgap diffs and private_vault header' } });
    expect(approveBtn).toBeEnabled();
    fireEvent.click(approveBtn);

    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(card, 'Verified airgap diffs and private_vault header'));
    expect(screen.getByRole('status')).toHaveTextContent('Approved batch wiki sync');
  });

  it('renders combined KbWikiSyncPanel with folders and pending batch sync plan', () => {
    const plan = planKbWikiSync({
      kbId: 'mev_hooks_2026',
      kbTitle: 'Uniswap v4 Hooks',
      custodyClass: 'topical_corpus',
      compiledPages: [{
        slug: 'uniswap-v4-poolmanager',
        title: 'Uniswap v4 PoolManager',
        kbId: 'mev_hooks_2026',
        custodyClass: 'topical_corpus',
        markdown: sampleNotes[1].markdown,
      }],
      existingNotes: [sampleNotes[1]],
    });
    render(<KbWikiSyncPanel notes={sampleNotes} pendingPlan={plan} />);
    expect(screen.getByTestId('kb-wiki-folder-tree')).toBeTruthy();
    expect(screen.getByTestId('wiki-sync-inbox-card')).toBeTruthy();
    expect(screen.getByTestId('wiki-sync-revisions-badge')).toHaveTextContent('0 revisions');
  });
});
