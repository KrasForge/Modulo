// "Add to Planner" for a stage's rhythm (Awareness daily, Exploration weekly, Maintenance monthly).
import { CalendarCheck, CalendarPlus } from 'lucide-react';
import { useLifeCollection } from '../useLifeCollection';
import { useOptionalPlugins } from './PluginProvider';
import { STAGE_RHYTHMS, hasRhythm, rhythmReminder } from './stageRhythms';

const REMINDERS = 'reminders-notifications';

export function StageRhythmButton({ stage }: { stage: string }) {
  const plugins = useOptionalPlugins();
  const rhythm = STAGE_RHYTHMS.find((item) => item.stage === stage);
  const [reminders, persist] = useLifeCollection(REMINDERS);
  if (!rhythm || (plugins && !plugins.isEnabled(REMINDERS))) return null;
  if (hasRhythm(reminders.records, rhythm)) return <span className="flex items-center gap-1 text-success"><CalendarCheck className="size-3" />In Planner ({rhythm.recurrence.toLowerCase()})</span>;
  return <button type="button" className="flex items-center gap-1 text-primary hover:underline"
    onClick={() => persist((current) => ({ ...current, records: [rhythmReminder(rhythm, new Date()), ...current.records] }))}>
    <CalendarPlus className="size-3" />Add to Planner ({rhythm.recurrence.toLowerCase()})</button>;
}
