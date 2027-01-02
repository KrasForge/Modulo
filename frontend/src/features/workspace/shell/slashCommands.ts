import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DOMAIN_III_WORKFLOWS,
  routeIntakeMode,
} from '../../knowledge/intakeModes';
import { startIntakeSession, submitIntakeStart } from '../../knowledge/useIntakeSession';
import type { ContextActions } from '../contexts/useFocusContexts';
import { missionsApi, readMissionText, type Mission } from '../missions/missionsApi';
import { drillPath } from '../drills/drillSources';
import type { Lens } from '../plugins/modes';
import type { SlashCommand } from './omnibar';

interface Shell { contexts: ContextActions; lens: Lens; navigate: (path: string) => void; notify: (title: string, description?: string) => void }

function buildDomainIIIWorkflows({ navigate, notify }: Pick<Shell, 'navigate' | 'notify'>): SlashCommand[] {
  return DOMAIN_III_WORKFLOWS.map((workflow) => ({
    verb: workflow.verb,
    hint: workflow.hint,
    run: (rest: string) => {
      const trimmed = rest.trim();
      if (workflow.verb === '/intake') {
        const routed = routeIntakeMode(trimmed);
        void submitIntakeStart({
          prompt: trimmed,
          mode: routed.mode,
          workflow: routed.workflow,
          decimalPacks: routed.decimalPacks,
        }).then((result) => {
          if (result.status === 'blocked') {
            notify(
              `Intake preflight blocked: ${routed.definition.label}`,
              result.preflight.blockers.map((b) => b.detail).join(' · '),
            );
          }
        });
        const params = new URLSearchParams({
          mode: routed.mode,
          workflow: routed.workflow,
          ...(trimmed ? { ask: trimmed } : {}),
        });
        notify(
          `Intake: ${routed.definition.label} (${routed.definition.defaultMinutes}m${routed.definition.hardCapMinutes ? ' cap' : ''})`,
          `${routed.workflow} · ${routed.decimalPacks.join(', ')}`,
        );
        navigate(`information-intake?${params}`);
        return;
      }

      if (workflow.verb === '/research') {
        const { ask, depth } = readMissionText(trimmed);
        startIntakeSession({ mode: 'deep_research', intent: ask, workflow: '/research' });
        const params = new URLSearchParams({
          mission: 'epistemic-researcher',
          mode: 'deep_research',
          ...(ask ? { ask } : {}),
          ...(depth ? { depth } : {}),
        });
        navigate(`missions?${params}`);
        return;
      }

      const modeId = workflow.mode === 'auto' ? 'exploration' : workflow.mode;
      startIntakeSession({ mode: modeId, intent: trimmed, workflow: workflow.verb });
      const kbWorkflows = new Set(['/kb-create', '/kg-extract', '/kg-link-analysis', '/kb-wiki']);
      const firstToken = kbWorkflows.has(workflow.verb) && trimmed ? trimmed.split(/\s+/)[0] : '';
      const kbId = firstToken && !firstToken.startsWith('-') ? firstToken : '';
      const params = new URLSearchParams({
        mode: modeId,
        workflow: workflow.verb.slice(1),
        ...(kbId ? { kb: kbId } : {}),
        ...(trimmed ? { ask: trimmed } : {}),
      });
      navigate(`${workflow.targetView}?${params}`);
    },
  }));
}

export function slashCommands({ contexts, lens, navigate, notify }: Shell, missions: readonly Mission[]): SlashCommand[] {
  const { state } = contexts;
  const own: SlashCommand[] = [
    { verb: '/park', hint: 'put the active context aside, with the next check', run: (rest) => {
      if (state.active === null) notify('No context is active', 'Alt+Shift+S starts one here.');
      else contexts.parkContext(state.active, rest);
    } },
    { verb: '/resume', hint: 'by its number, or the one parked last', run: (rest) => {
      const parked = state.contexts.filter((one) => one.parked).sort((a, b) => b.parked!.localeCompare(a.parked!));
      const slot = rest ? Number(rest) : parked[0]?.slot;
      if (slot === undefined) notify('Nothing is parked');
      else contexts.resume(slot);
    } },
    // Studying and weekly planning are quiet operator routines that stay available in Off-Hours.
    { verb: '/drill', hint: 'review what is due, in one deck or all', run: (deck) => navigate(drillPath(deck)) },
    { verb: '/review-week', hint: 'weekly planning brief across fitness, finance, drills and ROI', run: (week) =>
      navigate(`workspace-briefings${week ? `?week=${encodeURIComponent(week)}` : ''}`) },
  ];
  if (lens === 'off-hours') return own;

  own.push(
    { verb: '/bom-source', hint: 'what the stock has for the parts list of a project', run: (project) =>
      navigate(`electronics-orders${project ? `?check=${encodeURIComponent(project)}` : ''}`) },
    { verb: '/fab-release', hint: 'review a manufacturing candidate release and sign off', run: (project) =>
      navigate(`approvals?kind=fab_release${project ? `&project=${encodeURIComponent(project)}` : ''}`) },
    { verb: '/dr-drill', hint: 'inspect or run the disaster-recovery verification drill', run: (profile) =>
      navigate(`scheduled-runs?workflow=dr-drill${profile ? `&profile=${encodeURIComponent(profile)}` : ''}`) },
    { verb: '/rotate-trust', hint: 'guided CA, SOPS and receipt-key rollover runbook', run: (scope) =>
      navigate(`triggers?workflow=rotate-trust${scope ? `&scope=${encodeURIComponent(scope)}` : ''}`) },
    { verb: '/triage-capture', hint: 'triage unfiled captures into inbox proposals', run: (rest) =>
      navigate(`triage${rest ? `?query=${encodeURIComponent(rest)}` : ''}`) },
    { verb: '/ledger-reconcile', hint: 'reconcile bank exports in the owner-isolated finance ledger', run: (rest) =>
      navigate(`wealth-cashflow?reconcile=${rest ? encodeURIComponent(rest) : '1'}`) },
    ...buildDomainIIIWorkflows({ navigate, notify }),
  );

  // A mission costs money, so the command fills in the form and somebody still presses Start.
  // Deduplicate by verb so built-in deterministic commands and catalog entries never appear twice.
  const seen = new Set(own.map((command) => command.verb.toLowerCase()));
  const dynamic: SlashCommand[] = [];
  for (const mission of missions) {
    const verb = mission.command?.trim();
    if (!verb) continue;
    const key = verb.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    dynamic.push({
      verb,
      hint: mission.description,
      run: (rest: string) => {
        const { ask, depth } = readMissionText(rest);
        navigate(`missions?${new URLSearchParams({ mission: mission.name, ...(ask ? { ask } : {}), ...(depth ? { depth } : {}) })}`);
      },
    });
  }
  return [...own, ...dynamic];
}

/** The missions are asked for when the palette opens for the first time. */
export function useSlashCommands({ open, contexts, lens, navigate, notify }: Shell & { open: boolean }): SlashCommand[] {
  const [missions, setMissions] = useState<Mission[]>([]);
  const asked = useRef(false);
  useEffect(() => {
    if (!open || asked.current) return;
    asked.current = true;
    missionsApi.list().then((found) => setMissions(found.missions ?? []), () => { asked.current = false; });
  }, [open]);
  return useMemo(() => slashCommands({ contexts, lens, navigate, notify }, missions), [contexts, lens, navigate, notify, missions]);
}
