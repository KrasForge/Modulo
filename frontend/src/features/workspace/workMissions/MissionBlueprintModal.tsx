import { useState } from 'react';
import { Layers, Plus, Sparkles, X } from 'lucide-react';
import { Button, Input, cn } from '@/ui';
import type { MissionBlueprintId, MissionResourceBindings } from './workMissionsModel';
import { MISSION_BLUEPRINTS } from './workMissionsV2Helpers';

export interface MissionBlueprintModalProps {
  onCreate: (opts: {
    blueprintId: MissionBlueprintId;
    title: string;
    weeklyHoursTarget: number;
    bindings: MissionResourceBindings;
  }) => void;
  onCancel: () => void;
}

const BINDING_LABELS: Record<keyof MissionResourceBindings, { label: string; placeholder: string }> = {
  repo_path: { label: 'Repository Path', placeholder: 'KrasForge/Basanos' },
  git_branch: { label: 'Base / Working Branch', placeholder: 'main' },
  basanos_engagement_id: { label: 'Basanos Engagement ID', placeholder: 'ENG-2026-24' },
  substrate: { label: 'Target Substrate', placeholder: 'evm_protocol / systems_native / hw_rtl' },
  morphe_design_id: { label: 'Morphe Design ID', placeholder: 'SKY130-DMA-R2' },
  pcb_board_id: { label: 'PCB Board ID', placeholder: 'PCB-REV-B' },
  client_id: { label: 'Client ID', placeholder: 'CLIENT-ACME' },
  contract_id: { label: 'Contract / SOW ID', placeholder: 'SOW-2026-09' },
  noesis_kb_id: { label: 'Noesis KB ID', placeholder: 'kb-formal-systems' },
  vault_folder: { label: 'Vault Folder', placeholder: 'missions/research' },
  spec_path: { label: 'Formal Spec Path', placeholder: 'specs/custody.tla' },
};

/**
 * Six Built-In Mission Blueprints + Blank Mission Wizard (`Shift+N`, PR #166 §3.3).
 */
export function MissionBlueprintModal({ onCreate, onCancel }: MissionBlueprintModalProps) {
  const [selectedId, setSelectedId] = useState<MissionBlueprintId>('security_audit');
  const [title, setTitle] = useState('');
  const [hours, setHours] = useState('14');
  const [bindings, setBindings] = useState<MissionResourceBindings>({});

  const activeBlueprint = MISSION_BLUEPRINTS.find((b) => b.id === selectedId) ?? null;

  const handleSelectBlueprint = (id: MissionBlueprintId) => {
    setSelectedId(id);
    const bp = MISSION_BLUEPRINTS.find((b) => b.id === id);
    if (bp) setHours(String(bp.defaultWeeklyHours));
  };

  const fieldsToShow: Array<keyof MissionResourceBindings> = activeBlueprint
    ? activeBlueprint.requiredBindings
    : ['repo_path', 'git_branch'];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Mission Blueprint Wizard"
      data-testid="mission-blueprint-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = title.trim();
          if (!trimmed) return;
          onCreate({
            blueprintId: selectedId,
            title: trimmed,
            weeklyHoursTarget: Math.max(2, Number(hours) || 10),
            bindings,
          });
        }}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            <span>New Mission Blueprint</span>
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Close wizard"
            onClick={onCancel}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {/* Blueprint grid: Blank + 6 canonical blueprints */}
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              data-testid="blueprint-option-custom"
              onClick={() => handleSelectBlueprint('custom')}
              className={cn(
                'rounded-lg border p-2.5 text-left transition-colors',
                selectedId === 'custom'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:bg-surface-2/60',
              )}
            >
              <div className="font-medium text-foreground">Blank Mission</div>
              <div className="mt-0.5 text-xxs text-muted-foreground">
                Start clean with custom bindings and milestones.
              </div>
            </button>
            {MISSION_BLUEPRINTS.map((bp) => (
              <button
                key={bp.id}
                type="button"
                data-testid={`blueprint-option-${bp.id}`}
                onClick={() => handleSelectBlueprint(bp.id)}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  selectedId === bp.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-surface-2/60',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{bp.label}</span>
                  <span className="rounded bg-surface-2 px-1.5 py-px text-xxs tabular-nums text-muted-foreground">
                    {bp.defaultWeeklyHours}h/wk
                  </span>
                </div>
                <div className="mt-0.5 line-clamp-2 text-xxs text-muted-foreground">
                  {bp.tagline}
                </div>
              </button>
            ))}
          </div>

          {/* Title & Weekly Target */}
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <label className="space-y-1">
              <span className="text-xxs font-medium text-muted-foreground">Mission Title</span>
              <Input
                autoFocus
                required
                data-testid="blueprint-mission-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  activeBlueprint
                    ? `e.g. ${activeBlueprint.label} — Q1 Wave`
                    : 'Mission title…'
                }
                className="h-8 text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xxs font-medium text-muted-foreground">Hours / Week</span>
              <Input
                type="number"
                min={2}
                max={40}
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                className="h-8 text-xs tabular-nums"
              />
            </label>
          </div>

          {/* Required Resource Bindings */}
          <div className="space-y-2 rounded-lg border border-border/80 bg-surface/40 p-3">
            <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
              Bound Resources (Injected into Workflows & Pinned Tools)
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {fieldsToShow.map((field) => (
                <label key={field} className="space-y-1">
                  <span className="text-xxs text-muted-foreground">
                    {BINDING_LABELS[field].label}
                  </span>
                  <Input
                    value={bindings[field] ?? ''}
                    onChange={(e) => setBindings({ ...bindings, [field]: e.target.value })}
                    placeholder={BINDING_LABELS[field].placeholder}
                    className="h-7 font-mono text-xs"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Auto-Scaffolded Gates & Tasks Preview */}
          {activeBlueprint && (
            <div className="space-y-1.5 rounded-lg border border-border/70 bg-background p-3">
              <div className="flex items-center gap-1.5 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                <Layers className="size-3 text-primary" />
                <span>
                  Scaffolds {activeBlueprint.scaffoldGates.length} automated ◈ gates ·{' '}
                  {activeBlueprint.scaffoldTasks.length} human tasks ·{' '}
                  {activeBlueprint.defaultPinnedTools.length} pinned tools
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {activeBlueprint.scaffoldGates.map((g) => (
                  <span
                    key={g.title}
                    className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xxs text-primary"
                  >
                    <span>◈</span>
                    <span>{g.title}</span>
                  </span>
                ))}
                {activeBlueprint.scaffoldTasks.map((t) => (
                  <span
                    key={t.title}
                    className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xxs text-foreground"
                  >
                    <span>[ ]</span>
                    <span>{t.title}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" data-testid="create-blueprint-mission-btn" className="gap-1">
            <Plus className="size-3.5" />
            <span>Create Mission</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
