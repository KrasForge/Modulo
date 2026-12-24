import { useEffect, useMemo, useRef, useState } from 'react';
import type { ContextActions } from '../contexts/useFocusContexts';
import { missionsApi, readMissionText, type Mission } from '../missions/missionsApi';
import { drillPath } from '../drills/drillSources';
import type { Lens } from '../plugins/modes';
import type { SlashCommand } from './omnibar';

interface Shell { contexts: ContextActions; lens: Lens; navigate: (path: string) => void; notify: (title: string, description?: string) => void }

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
  ];
  // Studying is work of a kind, but Off-Hours hides only engineering and queues; a drill at night is one's own choice.
  own.push({ verb: '/drill', hint: 'review what is due, in one deck or all', run: (deck) => navigate(drillPath(deck)) });
  if (lens === 'off-hours') return own;
  own.push({ verb: '/bom-source', hint: 'what the stock has for the parts list of a project', run: (project) => navigate(`electronics-orders${project ? `?check=${encodeURIComponent(project)}` : ''}`) });
  // A mission costs money, so the command fills in the form and somebody still presses Start.
  return [...own, ...missions.filter((mission) => mission.command).map((mission) => ({ verb: mission.command!, hint: mission.description, run: (rest: string) => {
    const { ask, depth } = readMissionText(rest);
    navigate(`missions?${new URLSearchParams({ mission: mission.name, ...(ask ? { ask } : {}), ...(depth ? { depth } : {}) })}`);
  } }))];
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
