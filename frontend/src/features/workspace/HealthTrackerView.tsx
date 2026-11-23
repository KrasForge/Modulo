import { useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  CalendarClock,
  ClipboardList,
  HeartPulse,
  IdCard,
  Pill,
  Plus,
  Stethoscope,
  Thermometer,
  Trash2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge, Button, Checkbox, Input, Textarea, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import {
  CardGrid,
  Choice,
  ConfirmDelete,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  FilterChips,
  ListRow,
  ListRows,
  Metric,
  MetricRow,
  Panel,
  RecordCard,
  RecordSheet,
  SearchInput,
  Toolbar,
  ViewShell,
} from './viewkit';
import { PopoverEditor } from './EntryPopover';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { addDays, isoDate } from './planner';
import { LifeCollectionView } from './LifeCollectionView';
import { HEALTH_CONFIG } from './lifeConfigs';
import { useLifeCollections } from './useLifeCollection';
import { useHealthTrackerStore } from './usePluginDataStores';
import {
  ALLERGY_SEVERITIES,
  APPOINTMENT_STATUSES,
  BLOOD_TYPES,
  CONDITION_STATUSES,
  DOSE_STATUSES,
  FOOD_TIMINGS,
  METRIC_PRESETS,
  appointmentBrief,
  boosterAlerts,
  doseFor,
  dosesOn,
  formatDuration,
  formatRange,
  formatReading,
  healthAttention,
  healthTimeline,
  isOutOfRange,
  logAsNeededDose,
  medicationAdherence,
  metricReadings,
  metricSummary,
  newHealthId,
  readingStatus,
  recordRefill,
  refillStatus,
  removeMedication,
  removeMetric,
  scheduleFollowUp,
  setDose,
  summarizeSymptoms,
  symptomNames,
  type Allergy,
  type Appointment,
  type Condition,
  type DoseStatus,
  type HealthChecklistItem,
  type HealthMetric,
  type HealthProfile,
  type HealthReading,
  type HealthTrackerData,
  type Insurance,
  type Medication,
  type ReadingStatus,
  type SymptomEntry,
  type TimelineEvent,
  type Vaccination,
} from './healthTracker';

type Persist = (update: (current: HealthTrackerData) => HealthTrackerData) => boolean;
type HealthViewId = 'health-tracker' | 'health-measurements' | 'health-medications' | 'health-symptoms' | 'health-appointments' | 'health-profile';
const ATTENTION_VIEW: Record<'measurements' | 'medications' | 'appointments' | 'profile', HealthViewId> = {
  measurements: 'health-measurements', medications: 'health-medications', appointments: 'health-appointments', profile: 'health-profile',
};

const num = (value: string): number | undefined => {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
};
const numText = (value: number | undefined): string => value === undefined ? '' : String(value);
const split = (value: string): string[] => value.split(',').map((item) => item.trim()).filter(Boolean);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
const when = (item: { date: string; time?: string }): string => item.time ? `${item.date} ${item.time}` : item.date;

const STATUS_BADGE: Record<ReadingStatus, { label: string; variant: 'success' | 'destructive' | 'outline' }> = {
  'in-range': { label: 'In range', variant: 'success' },
  high: { label: 'Above range', variant: 'destructive' },
  low: { label: 'Below range', variant: 'destructive' },
  'no-range': { label: 'No target range', variant: 'outline' },
};
const ReadingBadge = ({ status }: { status: ReadingStatus }) => <Badge variant={STATUS_BADGE[status].variant}>{STATUS_BADGE[status].label}</Badge>;

const adherenceVariant = (percent: number | null): 'success' | 'warning' | 'destructive' | 'outline' =>
  percent === null ? 'outline' : percent >= 90 ? 'success' : percent >= 70 ? 'warning' : 'destructive';

/**
 * Health is one store shown as several tabs in the Health hub section. Each
 * tab is its own routed view; they all read and write the same record.
 */
function HealthPage({ title, icon, subtitle, render }: { title: string; icon: LucideIcon; subtitle: string; render: (data: HealthTrackerData, persist: Persist, today: string) => ReactNode }) {
  const [data, persist] = useHealthTrackerStore();
  const today = isoDate(new Date());
  return <ViewShell title={title} icon={icon} subtitle={subtitle}>{render(data, persist, today)}</ViewShell>;
}

export function HealthOverviewView({ navigateView }: Partial<WorkspaceViewProps>) {
  const open = (view: HealthViewId) => navigateView?.(view);
  return <HealthPage title="Health overview" icon={HeartPulse} subtitle="Today's doses and what needs attention across measurements, medications, visits and vaccinations." render={(data, persist, today) => <OverviewTab data={data} persist={persist} today={today} openView={open} />} />;
}
export const HealthMeasurementsView = () => <HealthPage title="Measurements" icon={Activity} subtitle="Metric series with personal target ranges, trends and out-of-range flags." render={(data, persist, today) => <MeasurementsTab data={data} persist={persist} today={today} />} />;
export const HealthMedicationsView = () => <HealthPage title="Medications" icon={Pill} subtitle="Dose schedules, adherence, stock and refills." render={(data, persist, today) => <MedicationsTab data={data} persist={persist} today={today} />} />;
export const HealthSymptomsView = () => <HealthPage title="Symptoms" icon={Thermometer} subtitle="Symptom diary and a timeline next to medication changes, doses, readings and visits." render={(data, persist, today) => <SymptomsTab data={data} persist={persist} today={today} />} />;
export const HealthAppointmentsView = () => <HealthPage title="Appointments" icon={Stethoscope} subtitle="Visit prep, a brief of what changed since the last visit, outcomes and follow-ups." render={(data, persist, today) => <AppointmentsTab data={data} persist={persist} today={today} />} />;
export const HealthProfileView = () => <HealthPage title="Health profile" icon={IdCard} subtitle="Blood type, allergies, conditions, vaccinations and insurance." render={(data, persist, today) => <ProfileTab data={data} persist={persist} today={today} />} />;
export const HealthCareItemsView = () => <LifeCollectionView config={HEALTH_CONFIG} />;

// ── Overview ───────────────────────────────────────────────────────────────

function OverviewTab({ data, persist, today, openView }: { data: HealthTrackerData; persist: Persist; today: string; openView: (view: HealthViewId) => void }) {
  const attention = healthAttention(data, today);
  const slots = dosesOn(data, today);
  const logged = slots.filter((slot) => slot.dose && slot.dose.status !== 'Skipped').length;
  const scheduled = data.medications.filter((medication) => medication.active && !medication.asNeeded);
  const month = scheduled.map((medication) => medicationAdherence(data, medication, addDays(today, -29), today, today));
  const due = month.reduce((sum, item) => sum + item.scheduled, 0);
  const adherent = month.reduce((sum, item) => sum + item.taken + item.late, 0);
  const percent = due ? Math.round((adherent / due) * 100) : null;
  const next = data.appointments.filter((item) => item.status === 'Planned' && item.date >= today).sort((a, b) => when(a).localeCompare(when(b)))[0];

  return (
    <div className="flex flex-col gap-4">
      <MetricRow>
        <Metric label="Doses today" value={slots.length ? `${logged}/${slots.length}` : '—'} detail={slots.length ? 'taken or late' : 'nothing scheduled'} icon={Pill} onOpen={() => openView('health-medications')} />
        <Metric label="30-day adherence" value={percent === null ? '—' : `${percent}%`} tone={percent === null ? 'default' : percent >= 90 ? 'success' : percent >= 70 ? 'warning' : 'danger'} detail={due ? `${adherent} of ${due} doses` : 'no scheduled doses'} icon={Activity} />
        <Metric label="Next appointment" value={next ? next.date : '—'} detail={next ? [next.title, next.providerName].filter(Boolean).join(' · ') : 'none planned'} icon={CalendarClock} onOpen={() => openView('health-appointments')} />
        <Metric label="Needs attention" value={attention.length} tone={attention.some((item) => item.tone === 'danger') ? 'danger' : attention.length ? 'warning' : 'success'} icon={ClipboardList} />
      </MetricRow>

      <Panel title="Needs attention" icon={ClipboardList} bodyClassName="p-0">
        {attention.length === 0 ? (
          <EmptyPanel title="Nothing needs attention" description="Refills, unlogged doses, out-of-range readings, boosters and upcoming visits show up here." />
        ) : (
          <ListRows>
            {attention.map((item) => (
              <ListRow
                key={item.id}
                title={item.title}
                detail={item.detail}
                onOpen={() => openView(ATTENTION_VIEW[item.tab])}
                openLabel={`${item.title}: open ${item.tab}`}
                meta={<Badge variant={item.tone === 'info' ? 'info' : item.tone === 'danger' ? 'destructive' : 'warning'}>{item.tone === 'danger' ? 'Urgent' : item.tone === 'info' ? 'Upcoming' : 'Soon'}</Badge>}
              />
            ))}
          </ListRows>
        )}
      </Panel>

      <Panel title="Today's doses" icon={Pill} bodyClassName="p-0">
        <DoseChecklist data={data} persist={persist} day={today} />
      </Panel>
    </div>
  );
}

function DoseChecklist({ data, persist, day }: { data: HealthTrackerData; persist: Persist; day: string }) {
  const slots = dosesOn(data, day);
  const asNeeded = data.medications.filter((medication) => medication.asNeeded && medication.active && medication.startDate <= day && (!medication.endDate || medication.endDate >= day));
  if (slots.length === 0 && asNeeded.length === 0) {
    return <EmptyPanel title="No doses scheduled" description="Add a medication with dose times to check doses off here." />;
  }
  const mark = (medicationId: string, slot: string, status: DoseStatus) => {
    const current = doseFor(data, medicationId, day, slot)?.status;
    persist((value) => setDose(value, medicationId, day, slot, current === status ? null : status));
  };
  return (
    <ListRows>
      {slots.map(({ medication, slot, dose }) => (
        <ListRow
          key={`${medication.id}-${slot}`}
          title={`${slot} · ${medication.name}`}
          detail={[medication.dosage, medication.foodTiming !== 'Any time' ? medication.foodTiming : ''].filter(Boolean).join(' · ') || undefined}
          muted={dose?.status === 'Skipped'}
          actions={
            <div className="flex gap-1" role="group" aria-label={`${medication.name} at ${slot}`}>
              {DOSE_STATUSES.map((status) => (
                <Button key={status} type="button" size="sm" variant={dose?.status === status ? (status === 'Skipped' ? 'destructive' : 'primary') : 'outline'} aria-pressed={dose?.status === status} onClick={() => mark(medication.id, slot, status)}>
                  {status}
                </Button>
              ))}
            </div>
          }
        />
      ))}
      {asNeeded.map((medication) => {
        const count = data.doses.filter((dose) => dose.medicationId === medication.id && dose.date === day && dose.status !== 'Skipped').length;
        return (
          <ListRow
            key={medication.id}
            title={`As needed · ${medication.name}`}
            detail={`${medication.dosage || 'No dosage'} · ${plural(count, 'dose')} today`}
            actions={<Button type="button" size="sm" variant="outline" onClick={() => persist((value) => logAsNeededDose(value, medication.id, day))}><Plus className="size-4" aria-hidden="true" />Log dose</Button>}
          />
        );
      })}
    </ListRows>
  );
}

// ── Measurements ───────────────────────────────────────────────────────────

const blankMetric = (): HealthMetric => ({ id: newHealthId('metric'), name: '', unit: '', archived: false });

function MetricFields({ draft, setDraft }: { draft: HealthMetric; setDraft: (next: HealthMetric) => void }) {
  const paired = !!draft.secondaryLabel;
  return (
    <>
      <FieldGroup legend="Metric" columns={2}>
        <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Weight" /></Field>
        <Field label="Unit"><Input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} placeholder="kg" /></Field>
        <Field label="Paired reading" hint="Two values per reading, like blood pressure." className="sm:col-span-2">
          <Checkbox checked={paired} onCheckedChange={(checked) => setDraft(checked === true ? { ...draft, primaryLabel: draft.primaryLabel ?? 'First', secondaryLabel: 'Second' } : { ...draft, primaryLabel: undefined, secondaryLabel: undefined, secondaryLow: undefined, secondaryHigh: undefined })} />
        </Field>
        {paired && (
          <>
            <Field label="First value label"><Input value={draft.primaryLabel ?? ''} onChange={(event) => setDraft({ ...draft, primaryLabel: event.target.value || undefined })} /></Field>
            <Field label="Second value label"><Input value={draft.secondaryLabel ?? ''} onChange={(event) => setDraft({ ...draft, secondaryLabel: event.target.value || 'Second' })} /></Field>
          </>
        )}
      </FieldGroup>
      <FieldGroup legend="Target range" columns={2}>
        <Field label={paired ? `${draft.primaryLabel || 'First'} low` : 'Low'} hint="Your personal target, e.g. from your clinician."><Input inputMode="decimal" value={numText(draft.low)} onChange={(event) => setDraft({ ...draft, low: num(event.target.value) })} /></Field>
        <Field label={paired ? `${draft.primaryLabel || 'First'} high` : 'High'}><Input inputMode="decimal" value={numText(draft.high)} onChange={(event) => setDraft({ ...draft, high: num(event.target.value) })} /></Field>
        {paired && (
          <>
            <Field label={`${draft.secondaryLabel} low`}><Input inputMode="decimal" value={numText(draft.secondaryLow)} onChange={(event) => setDraft({ ...draft, secondaryLow: num(event.target.value) })} /></Field>
            <Field label={`${draft.secondaryLabel} high`}><Input inputMode="decimal" value={numText(draft.secondaryHigh)} onChange={(event) => setDraft({ ...draft, secondaryHigh: num(event.target.value) })} /></Field>
          </>
        )}
      </FieldGroup>
    </>
  );
}

interface ReadingDraft { metricId: string; date: string; time: string; value: string; secondary: string; note: string; }

function MeasurementsTab({ data, persist, today }: { data: HealthTrackerData; persist: Persist; today: string }) {
  const [metricDraft, setMetricDraft] = useState(blankMetric);
  const [reading, setReading] = useState<ReadingDraft>({ metricId: '', date: today, time: '', value: '', secondary: '', note: '' });
  const [showArchived, setShowArchived] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const metrics = data.metrics.filter((metric) => showArchived || !metric.archived);
  const readingMetric = data.metrics.find((metric) => metric.id === (reading.metricId || metrics[0]?.id));
  const open = data.metrics.find((metric) => metric.id === openId) ?? null;

  const addMetric = () => {
    if (!metricDraft.name.trim()) return;
    if (persist((current) => ({ ...current, metrics: [...current.metrics, { ...metricDraft, name: metricDraft.name.trim(), unit: metricDraft.unit.trim() }] }))) setMetricDraft(blankMetric());
  };
  const addPreset = (name: string) => {
    const preset = METRIC_PRESETS.find((item) => item.name === name);
    if (preset) setMetricDraft({ ...blankMetric(), ...preset });
  };
  const value = num(reading.value);
  const secondary = num(reading.secondary);
  const canLog = !!readingMetric && value !== undefined && !!reading.date && (!readingMetric.secondaryLabel || secondary !== undefined);
  const logReading = () => {
    if (!canLog || !readingMetric) return;
    const next: HealthReading = { id: newHealthId('reading'), metricId: readingMetric.id, date: reading.date, time: reading.time || undefined, value: value!, secondary: readingMetric.secondaryLabel ? secondary : undefined, note: reading.note.trim() || undefined };
    if (persist((current) => ({ ...current, readings: [...current.readings, next] }))) setReading({ ...reading, value: '', secondary: '', note: '' });
  };

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add metric" description="Pick a preset or define your own. Target ranges are optional and personal.">
          <Choice label="Start from preset" value="" clearable clearLabel="Custom" options={METRIC_PRESETS.map((preset) => preset.name)} onChange={addPreset} />
          <MetricFields draft={metricDraft} setDraft={setMetricDraft} />
          <Button onClick={addMetric} disabled={!metricDraft.name.trim()}><Plus className="size-4" aria-hidden="true" />Add metric</Button>
        </PopoverEditor>
        {data.metrics.length > 0 && (
          <PopoverEditor title="Log reading">
            <Choice label="Metric" value={readingMetric?.id} options={data.metrics.filter((metric) => !metric.archived).map((metric) => ({ value: metric.id, label: metric.name }))} onChange={(metricId) => setReading({ ...reading, metricId })} />
            <Field label="Date"><Input type="date" value={reading.date} onChange={(event) => setReading({ ...reading, date: event.target.value })} /></Field>
            <Field label="Time"><Input type="time" value={reading.time} onChange={(event) => setReading({ ...reading, time: event.target.value })} /></Field>
            <Field label={readingMetric?.secondaryLabel ? (readingMetric.primaryLabel ?? 'First') : `Value${readingMetric?.unit ? ` (${readingMetric.unit})` : ''}`}><Input inputMode="decimal" value={reading.value} onChange={(event) => setReading({ ...reading, value: event.target.value })} onKeyDown={(event) => event.key === 'Enter' && logReading()} /></Field>
            {readingMetric?.secondaryLabel && <Field label={readingMetric.secondaryLabel}><Input inputMode="decimal" value={reading.secondary} onChange={(event) => setReading({ ...reading, secondary: event.target.value })} onKeyDown={(event) => event.key === 'Enter' && logReading()} /></Field>}
            <Field label="Note"><Input value={reading.note} onChange={(event) => setReading({ ...reading, note: event.target.value })} placeholder="After a run, fasting…" /></Field>
            <Button onClick={logReading} disabled={!canLog}><Plus className="size-4" aria-hidden="true" />Log reading</Button>
          </PopoverEditor>
        )}
        {data.metrics.some((metric) => metric.archived) && (
          <Button type="button" size="sm" variant="ghost" aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>{showArchived ? 'Hide archived' : 'Show archived'}</Button>
        )}
      </Toolbar>

      {metrics.length === 0 ? (
        <EmptyPanel icon={Activity} size="page" title="No metrics yet" description="Add weight, blood pressure, resting heart rate or your own metric, then log readings over time." />
      ) : (
        <CardGrid>
          {metrics.map((metric) => {
            const summary = metricSummary(data, metric);
            const range = formatRange(metric.low, metric.high);
            return (
              <RecordCard
                key={metric.id}
                title={metric.name}
                onOpen={() => setOpenId(metric.id)}
                badges={<>{summary.latest && <ReadingBadge status={summary.status} />}{metric.archived && <Badge variant="outline">Archived</Badge>}</>}
                detail={
                  <>
                    <p className="text-base font-semibold text-foreground">{summary.latest ? formatReading(metric, summary.latest) : 'No readings'}</p>
                    <p>{summary.latest ? `${when(summary.latest)}${summary.delta !== undefined ? ` · ${summary.delta > 0 ? '+' : ''}${summary.delta} vs previous` : ''}` : 'Log a reading to start the series.'}</p>
                    {summary.count > 1 && <TrendChart metric={metric} readings={metricReadings(data, metric.id).slice(-30)} compact />}
                  </>
                }
                footer={`${plural(summary.count, 'reading')}${range ? ` · target ${range}` : ''}`}
              />
            );
          })}
        </CardGrid>
      )}

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? [open.unit, formatRange(open.low, open.high) && `target ${formatRange(open.low, open.high)}`, open.secondaryLabel && formatRange(open.secondaryLow, open.secondaryHigh) && `${open.secondaryLabel} ${formatRange(open.secondaryLow, open.secondaryHigh)}`].filter(Boolean).join(' · ') : undefined}
        renderEdit={(draft, setDraft) => <MetricFields draft={draft} setDraft={setDraft} />}
        onSave={(next) => persist((current) => ({ ...current, metrics: current.metrics.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        contentClassName="sm:max-w-2xl"
        actions={open && (
          <>
            <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, metrics: current.metrics.map((item) => item.id === open.id ? { ...item, archived: !item.archived } : item) }))}>{open.archived ? 'Unarchive' : 'Archive'}</Button>
            <ConfirmDelete itemName={open.name} itemLabel="metric" consequence="All of its readings are deleted with it. Archive it instead to keep the history." onDelete={() => { persist((current) => removeMetric(current, open.id)); setOpenId(null); }} />
          </>
        )}
      >
        {open && <MetricDetail data={data} persist={persist} metric={open} />}
      </RecordSheet>
    </div>
  );
}

function MetricDetail({ data, persist, metric }: { data: HealthTrackerData; persist: Persist; metric: HealthMetric }) {
  const readings = metricReadings(data, metric.id);
  if (readings.length === 0) return <EmptyPanel title="No readings yet" description="Use “Log reading” to add the first value." />;
  return (
    <div className="flex flex-col gap-4">
      <TrendChart metric={metric} readings={readings.slice(-90)} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{metric.name} readings, newest first</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr><th scope="col" className="py-1 pr-3 font-medium">When</th><th scope="col" className="py-1 pr-3 font-medium">Value</th><th scope="col" className="py-1 pr-3 font-medium">Status</th><th scope="col" className="py-1 pr-3 font-medium">Note</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {[...readings].reverse().map((reading) => (
              <tr key={reading.id}>
                <td className="py-1.5 pr-3 font-mono text-xs">{when(reading)}</td>
                <td className="py-1.5 pr-3 tabular-nums">{formatReading(metric, reading)}</td>
                <td className="py-1.5 pr-3"><ReadingBadge status={readingStatus(metric, reading)} /></td>
                <td className="py-1.5 pr-3 text-muted-foreground">{reading.note}</td>
                <td className="py-1.5 text-right"><ConfirmDelete itemName={`${metric.name} reading on ${when(reading)}`} itemLabel="reading" onDelete={() => persist((current) => ({ ...current, readings: current.readings.filter((item) => item.id !== reading.id) }))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Line chart of one metric with its target band. A paired metric draws the
 * second value dashed and carries a legend, so identity never rests on color.
 * Every point has a hover/focus title, and the reading table beside it is the
 * accessible table view.
 */
function TrendChart({ metric, readings, compact = false }: { metric: HealthMetric; readings: HealthReading[]; compact?: boolean }) {
  const width = 320;
  const height = compact ? 56 : 160;
  const pad = compact ? { top: 4, right: 4, bottom: 4, left: 4 } : { top: 10, right: 10, bottom: 20, left: 34 };
  const values = readings.flatMap((reading) => [reading.value, ...(metric.secondaryLabel && reading.secondary !== undefined ? [reading.secondary] : [])]);
  const bounds = [metric.low, metric.high, ...(metric.secondaryLabel ? [metric.secondaryLow, metric.secondaryHigh] : [])].filter((item): item is number => item !== undefined);
  let min = Math.min(...values, ...bounds);
  let max = Math.max(...values, ...bounds);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  min -= span * 0.08;
  max += span * 0.08;
  const x = (index: number) => pad.left + (readings.length === 1 ? (width - pad.left - pad.right) / 2 : (index / (readings.length - 1)) * (width - pad.left - pad.right));
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min)) * (height - pad.top - pad.bottom);
  const path = (pick: (reading: HealthReading) => number | undefined) => readings
    .map((reading, index) => ({ index, value: pick(reading) }))
    .filter((point): point is { index: number; value: number } => point.value !== undefined)
    .map((point, order) => `${order ? 'L' : 'M'}${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const band = (low?: number, high?: number) => low === undefined && high === undefined ? null : (
    <rect x={pad.left} width={width - pad.left - pad.right} y={y(high ?? max)} height={Math.max(0, y(low ?? min) - y(high ?? max))} className="fill-success/10" />
  );
  const latest = readings.at(-1)!;
  const label = `${metric.name} trend, ${readings.length} readings from ${readings[0].date} to ${latest.date}; latest ${formatReading(metric, latest)}`;
  const paired = !!metric.secondaryLabel;

  return (
    <figure className={cn('m-0', compact && 'mt-2')}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="h-auto w-full overflow-visible">
        {band(metric.low, metric.high)}
        {paired && band(metric.secondaryLow, metric.secondaryHigh)}
        {!compact && (
          <g className="fill-muted-foreground text-xxs">
            <text x={pad.left - 4} y={y(max) + 8} textAnchor="end">{Math.round(max)}</text>
            <text x={pad.left - 4} y={y(min)} textAnchor="end">{Math.round(min)}</text>
            <text x={pad.left} y={height - 4}>{readings[0].date}</text>
            <text x={width - pad.right} y={height - 4} textAnchor="end">{latest.date}</text>
            <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="stroke-border" strokeWidth={1} />
          </g>
        )}
        <path d={path((reading) => reading.value)} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {paired && <path d={path((reading) => reading.secondary)} fill="none" className="stroke-info" strokeWidth={2} strokeDasharray="5 3" strokeLinejoin="round" strokeLinecap="round" />}
        {readings.map((reading, index) => {
          const out = isOutOfRange(readingStatus(metric, reading));
          const title = `${when(reading)}: ${formatReading(metric, reading)}${out ? ' (out of range)' : ''}${reading.note ? ` — ${reading.note}` : ''}`;
          return (
            <g key={reading.id}>
              <circle cx={x(index)} cy={y(reading.value)} r={compact ? 2 : 3} className={cn(out ? 'fill-destructive' : 'fill-primary', 'stroke-background')} strokeWidth={2} />
              {paired && reading.secondary !== undefined && <circle cx={x(index)} cy={y(reading.secondary)} r={compact ? 2 : 3} className={cn(out ? 'fill-destructive' : 'fill-info', 'stroke-background')} strokeWidth={2} />}
              {!compact && <rect x={x(index) - 8} y={pad.top} width={16} height={height - pad.top - pad.bottom} fill="transparent"><title>{title}</title></rect>}
            </g>
          );
        })}
      </svg>
      {paired && !compact && (
        <figcaption className="mt-1 flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><svg width="18" height="4" aria-hidden="true"><line x1="0" x2="18" y1="2" y2="2" className="stroke-primary" strokeWidth={2} /></svg>{metric.primaryLabel ?? 'First'}</span>
          <span className="flex items-center gap-1.5"><svg width="18" height="4" aria-hidden="true"><line x1="0" x2="18" y1="2" y2="2" className="stroke-info" strokeWidth={2} strokeDasharray="5 3" /></svg>{metric.secondaryLabel}</span>
          {(metric.low !== undefined || metric.high !== undefined) && <span className="flex items-center gap-1.5"><span className="inline-block size-3 rounded-sm bg-success/10 ring-1 ring-success/30" aria-hidden="true" />Target range</span>}
        </figcaption>
      )}
    </figure>
  );
}

// ── Medications ────────────────────────────────────────────────────────────

const blankMedication = (today: string): Medication => ({
  id: newHealthId('med'), name: '', dosage: '', doseTimes: ['08:00'], asNeeded: false, foodTiming: 'Any time', startDate: today, active: true, unitsPerDose: 1, refillLeadDays: 7,
});

function MedicationFields({ draft, setDraft }: { draft: Medication; setDraft: (next: Medication) => void }) {
  const [timeDraft, setTimeDraft] = useState('');
  const addTime = () => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeDraft)) return;
    setDraft({ ...draft, doseTimes: [...new Set([...draft.doseTimes, timeDraft])].sort() });
    setTimeDraft('');
  };
  return (
    <>
      <FieldGroup legend="Medication" columns={2}>
        <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Ramipril" /></Field>
        <Field label="Dosage"><Input value={draft.dosage} onChange={(event) => setDraft({ ...draft, dosage: event.target.value })} placeholder="5 mg" /></Field>
        <Choice label="Food" value={draft.foodTiming} options={FOOD_TIMINGS} onChange={(foodTiming) => setDraft({ ...draft, foodTiming: foodTiming as Medication['foodTiming'] })} />
        <Field label="Prescriber"><Input value={draft.prescriber ?? ''} onChange={(event) => setDraft({ ...draft, prescriber: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Schedule" columns={2}>
        <Field label="As needed" hint="No fixed times; log each dose when you take it." className="sm:col-span-2">
          <Checkbox checked={draft.asNeeded} onCheckedChange={(checked) => setDraft({ ...draft, asNeeded: checked === true })} />
        </Field>
        {!draft.asNeeded && (
          <Field label="Dose times" className="sm:col-span-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {draft.doseTimes.map((time) => (
                <Badge key={time} variant="secondary" className="gap-1">
                  {time}
                  <button type="button" aria-label={`Remove ${time}`} className="text-muted-foreground hover:text-destructive" onClick={() => setDraft({ ...draft, doseTimes: draft.doseTimes.filter((item) => item !== time) })}><Trash2 className="size-3" /></button>
                </Badge>
              ))}
              <Input type="time" value={timeDraft} onChange={(event) => setTimeDraft(event.target.value)} className="h-8 w-28" aria-label="New dose time" />
              <Button type="button" size="sm" variant="outline" onClick={addTime} disabled={!timeDraft}>Add time</Button>
            </div>
          </Field>
        )}
        <Field label="Start date"><Input type="date" value={draft.startDate} onChange={(event) => setDraft({ ...draft, startDate: event.target.value })} /></Field>
        <Field label="End date" hint="Leave empty for ongoing."><Input type="date" value={draft.endDate ?? ''} onChange={(event) => setDraft({ ...draft, endDate: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Stock & refills" columns={2}>
        <Field label="Units per dose"><Input inputMode="decimal" value={numText(draft.unitsPerDose)} onChange={(event) => setDraft({ ...draft, unitsPerDose: Math.max(0, num(event.target.value) ?? 0) })} /></Field>
        <Field label="Stock on hand" hint="Leave empty to skip refill tracking."><Input inputMode="decimal" value={numText(draft.stock)} onChange={(event) => { const stock = num(event.target.value); setDraft({ ...draft, stock, stockCountedOn: stock === undefined ? undefined : draft.stockCountedOn ?? isoDate(new Date()) }); }} /></Field>
        <Field label="Counted on"><Input type="date" value={draft.stockCountedOn ?? ''} disabled={draft.stock === undefined} onChange={(event) => setDraft({ ...draft, stockCountedOn: event.target.value || undefined })} /></Field>
        <Field label="Warn days before running out"><Input inputMode="numeric" value={numText(draft.refillLeadDays)} onChange={(event) => setDraft({ ...draft, refillLeadDays: Math.max(0, Math.round(num(event.target.value) ?? 0)) })} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
      </FieldGroup>
    </>
  );
}

function MedicationsTab({ data, persist, today }: { data: HealthTrackerData; persist: Persist; today: string }) {
  const [draft, setDraft] = useState(() => blankMedication(today));
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'active' | 'stopped' | 'all'>('active');
  const [openId, setOpenId] = useState<string | null>(null);
  const [refill, setRefill] = useState('');
  const isActive = (medication: Medication) => medication.active && (!medication.endDate || medication.endDate >= today);
  const filtered = data.medications.filter((medication) => {
    if (filter === 'active' && !isActive(medication)) return false;
    if (filter === 'stopped' && isActive(medication)) return false;
    const needle = query.trim().toLowerCase();
    return !needle || [medication.name, medication.dosage, medication.prescriber ?? ''].join(' ').toLowerCase().includes(needle);
  }).sort((a, b) => a.name.localeCompare(b.name));
  const open = data.medications.find((medication) => medication.id === openId) ?? null;
  const canAdd = !!draft.name.trim() && (draft.asNeeded || draft.doseTimes.length > 0);
  const add = () => {
    if (!canAdd) return;
    if (persist((current) => ({ ...current, medications: [...current.medications, { ...draft, name: draft.name.trim(), dosage: draft.dosage.trim() }] }))) setDraft(blankMedication(today));
  };
  const counts = { active: data.medications.filter(isActive).length, stopped: data.medications.filter((item) => !isActive(item)).length, all: data.medications.length };

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add medication">
          <MedicationFields draft={draft} setDraft={setDraft} />
          <Button onClick={add} disabled={!canAdd}><Plus className="size-4" aria-hidden="true" />Add medication</Button>
        </PopoverEditor>
        <SearchInput value={query} onChange={setQuery} placeholder="Search medications…" label="Search medications" />
        <FilterChips label="Filter medications" value={filter} onChange={setFilter} options={[{ value: 'active', label: 'Active', count: counts.active }, { value: 'stopped', label: 'Stopped', count: counts.stopped }, { value: 'all', label: 'All', count: counts.all }]} />
      </Toolbar>

      {data.medications.some((medication) => medication.active) && (
        <Panel title="Today" icon={Pill} bodyClassName="p-0"><DoseChecklist data={data} persist={persist} day={today} /></Panel>
      )}

      <Panel title="Medications" icon={Pill} bodyClassName="p-0">
        {filtered.length === 0 ? (
          <EmptyPanel title={data.medications.length ? 'No medications match' : 'No medications yet'} description={data.medications.length ? 'Try another search or filter.' : 'Add a medication with its dose times to track adherence and refills.'} />
        ) : (
          <ListRows>
            {filtered.map((medication) => {
              const adherence = medicationAdherence(data, medication, addDays(today, -29), today, today);
              const stock = refillStatus(data, medication, today);
              return (
                <ListRow
                  key={medication.id}
                  title={medication.name}
                  onOpen={() => { setOpenId(medication.id); setRefill(''); }}
                  muted={!isActive(medication)}
                  detail={[medication.dosage, medication.asNeeded ? 'as needed' : medication.doseTimes.join(', '), medication.foodTiming !== 'Any time' ? medication.foodTiming.toLowerCase() : ''].filter(Boolean).join(' · ')}
                  meta={
                    <>
                      {!medication.asNeeded && <Badge variant={adherenceVariant(adherence.percent)}>{adherence.percent === null ? 'No doses due' : `${adherence.percent}% · 30 d`}</Badge>}
                      {stock && <Badge variant={stock.due ? (stock.remaining <= 0 ? 'destructive' : 'warning') : 'outline'}>{stock.due ? 'Refill' : `${stock.remaining} left`}</Badge>}
                    </>
                  }
                />
              );
            })}
          </ListRows>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open?.dosage || undefined}
        renderEdit={(current, setCurrent) => <MedicationFields draft={current} setDraft={setCurrent} />}
        onSave={(next) => persist((current) => ({ ...current, medications: current.medications.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        contentClassName="sm:max-w-2xl"
        actions={open && (
          <>
            <Button type="button" variant="outline" onClick={() => persist((current) => ({ ...current, medications: current.medications.map((item) => item.id === open.id ? (item.active ? { ...item, active: false, endDate: item.endDate ?? today } : { ...item, active: true, endDate: item.endDate && item.endDate < today ? undefined : item.endDate }) : item) }))}>
              {open.active ? 'Stop medication' : 'Resume'}
            </Button>
            <ConfirmDelete itemName={open.name} itemLabel="medication" consequence="Its whole dose history is deleted with it. Stop it instead to keep adherence history." onDelete={() => { persist((current) => removeMedication(current, open.id)); setOpenId(null); }} />
          </>
        )}
      >
        {open && (() => {
          const week = medicationAdherence(data, open, addDays(today, -6), today, today);
          const month = medicationAdherence(data, open, addDays(today, -29), today, today);
          const stock = refillStatus(data, open, today);
          return (
            <div className="flex flex-col gap-4">
              <FactGrid>
                <Fact label="Schedule" value={open.asNeeded ? 'As needed' : open.doseTimes.join(', ')} />
                <Fact label="Food" value={open.foodTiming} />
                <Fact label="Course" value={`${open.startDate} → ${open.endDate ?? 'ongoing'}`} />
                <Fact label="Prescriber" value={open.prescriber} />
                {!open.asNeeded && <Fact label="Adherence, 7 days" value={week.percent === null ? undefined : `${week.percent}% (${week.taken + week.late}/${week.scheduled})`} emphasis />}
                {!open.asNeeded && <Fact label="Adherence, 30 days" value={month.percent === null ? undefined : `${month.percent}% · ${month.late} late · ${month.skipped} skipped · ${month.missed} unlogged`} />}
                <Fact label="Stock left" value={stock ? `${stock.remaining} (${open.unitsPerDose} per dose)` : undefined} placeholder="Not tracked" />
                <Fact label="Runs out" value={stock?.runsOutOn ? `${stock.runsOutOn}${stock.refillBy ? ` · refill by ${stock.refillBy}` : ''}` : undefined} emphasis={stock?.due} />
                <Fact label="Notes" value={open.notes} wide />
              </FactGrid>
              <FieldGroup legend="Record a refill" columns={2}>
                <Field label="New stock count" hint="Counts from today; earlier doses no longer reduce it.">
                  <Input inputMode="decimal" value={refill} onChange={(event) => setRefill(event.target.value)} />
                </Field>
                <div className="flex items-end">
                  <Button type="button" variant="outline" disabled={num(refill) === undefined} onClick={() => { const count = num(refill); if (count !== undefined && persist((current) => recordRefill(current, open.id, count, today))) setRefill(''); }}>Save refill</Button>
                </div>
              </FieldGroup>
              {!open.asNeeded && <DoseHistory data={data} medication={open} today={today} />}
            </div>
          );
        })()}
      </RecordSheet>
    </div>
  );
}

function DoseHistory({ data, medication, today }: { data: HealthTrackerData; medication: Medication; today: string }) {
  const days = Array.from({ length: 14 }, (_, index) => addDays(today, index - 13)).filter((day) => day >= medication.startDate);
  if (days.length === 0 || medication.doseTimes.length === 0) return null;
  const tone: Record<DoseStatus, string> = { Taken: 'bg-success/70', Late: 'bg-warning/70', Skipped: 'bg-destructive/70' };
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Last 14 days</h4>
      <table className="text-xxs">
        <caption className="sr-only">Dose log for {medication.name}, last 14 days</caption>
        <thead><tr><th scope="col"><span className="sr-only">Time</span></th>{days.map((day) => <th key={day} scope="col" className="px-0.5 font-normal text-muted-foreground">{day.slice(8)}</th>)}</tr></thead>
        <tbody>
          {medication.doseTimes.map((slot) => (
            <tr key={slot}>
              <th scope="row" className="pr-2 text-left font-mono font-normal text-muted-foreground">{slot}</th>
              {days.map((day) => {
                const dose = doseFor(data, medication.id, day, slot);
                const pending = !dose && day === today;
                const label = dose ? dose.status : pending ? 'Pending' : 'Not logged';
                return (
                  <td key={day} className="p-0.5">
                    <span title={`${day} ${slot}: ${label}`} aria-label={`${day} ${slot}: ${label}`} className={cn('block size-4 rounded-sm text-center leading-4', dose ? tone[dose.status] : pending ? 'border border-dashed border-border' : 'bg-muted')}>
                      {dose?.status === 'Skipped' ? '×' : dose?.status === 'Late' ? '!' : ''}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xxs text-muted-foreground">Green taken · amber late (!) · red skipped (×) · grey not logged</p>
    </div>
  );
}

// ── Symptoms ───────────────────────────────────────────────────────────────

const blankSymptom = (today: string, name = ''): SymptomEntry => ({ id: newHealthId('symptom'), name, date: today, severity: 3, triggers: [] });

function SymptomFields({ draft, setDraft, names }: { draft: SymptomEntry; setDraft: (next: SymptomEntry) => void; names: string[] }) {
  return (
    <FieldGroup legend="Episode" columns={2}>
      <Field label="Symptom" hint={names.length ? 'Reuse a name to group episodes.' : undefined}>
        <Input value={draft.name} list="health-symptom-names" onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Headache" />
      </Field>
      <datalist id="health-symptom-names">{names.map((name) => <option key={name} value={name} />)}</datalist>
      <Field label="Severity (0–10)" hint="0 none · 10 worst imaginable">
        <div className="flex items-center gap-2">
          <input type="range" min={0} max={10} step={1} value={draft.severity} onChange={(event) => setDraft({ ...draft, severity: Number(event.target.value) })} className="flex-1 accent-primary" aria-valuetext={`${draft.severity} of 10`} />
          <span className="w-8 text-right font-mono text-sm tabular-nums">{draft.severity}</span>
        </div>
      </Field>
      <Field label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></Field>
      <Field label="Time"><Input type="time" value={draft.time ?? ''} onChange={(event) => setDraft({ ...draft, time: event.target.value || undefined })} /></Field>
      <Field label="Duration (minutes)"><Input inputMode="numeric" value={numText(draft.durationMinutes)} onChange={(event) => { const minutes = num(event.target.value); setDraft({ ...draft, durationMinutes: minutes === undefined ? undefined : Math.max(0, Math.round(minutes)) }); }} /></Field>
      <Field label="Body location"><Input value={draft.location ?? ''} onChange={(event) => setDraft({ ...draft, location: event.target.value || undefined })} placeholder="Left temple" /></Field>
      <Field label="Triggers" hint="Comma separated." className="sm:col-span-2"><Input value={draft.triggers.join(', ')} onChange={(event) => setDraft({ ...draft, triggers: split(event.target.value) })} placeholder="Screen time, poor sleep" /></Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
    </FieldGroup>
  );
}

const RANGES = [{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '365', label: '1 year' }] as const;
const KIND_LABEL: Record<TimelineEvent['kind'], string> = { symptom: 'Symptom', 'medication-start': 'Medication', 'medication-stop': 'Medication', 'dose-skipped': 'Dose', reading: 'Reading', appointment: 'Visit' };
const TONE_VARIANT: Record<TimelineEvent['tone'], 'secondary' | 'warning' | 'destructive' | 'info' | 'success'> = { default: 'secondary', warning: 'warning', danger: 'destructive', info: 'info', success: 'success' };

function SymptomsTab({ data, persist, today }: { data: HealthTrackerData; persist: Persist; today: string }) {
  const names = symptomNames(data);
  const [draft, setDraft] = useState(() => blankSymptom(today));
  const [symptom, setSymptom] = useState('');
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>('90');
  const [allReadings, setAllReadings] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const from = addDays(today, -(Number(range) - 1));
  const events = useMemo(() => healthTimeline(data, { from, to: today, symptom: symptom || undefined, allReadings }), [data, from, today, symptom, allReadings]);
  const summaries = summarizeSymptoms(data.symptoms.filter((item) => item.date >= from && item.date <= today));
  const open = data.symptoms.find((item) => item.id === openId) ?? null;
  const add = () => {
    if (!draft.name.trim() || !draft.date) return;
    if (persist((current) => ({ ...current, symptoms: [...current.symptoms, { ...draft, name: draft.name.trim() }] }))) setDraft(blankSymptom(today, draft.name.trim()));
  };
  const days = [...new Set(events.map((event) => event.date))];

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Log symptom">
          <SymptomFields draft={draft} setDraft={setDraft} names={names} />
          <Button onClick={add} disabled={!draft.name.trim() || !draft.date}><Plus className="size-4" aria-hidden="true" />Log symptom</Button>
        </PopoverEditor>
        {names.length > 0 && <div className="w-48"><Choice label="Symptom" layout="inspector" value={symptom} clearable clearLabel="All symptoms" placeholder="All symptoms" options={names} onChange={setSymptom} /></div>}
        <FilterChips label="Time range" value={range} onChange={setRange} options={RANGES} />
        <Button type="button" size="sm" variant="ghost" aria-pressed={allReadings} onClick={() => setAllReadings(!allReadings)}>{allReadings ? 'Out-of-range readings only' : 'Show all readings'}</Button>
      </Toolbar>

      {summaries.length > 0 && (
        <MetricRow>
          {summaries.slice(0, 4).map((item) => (
            <Metric key={item.name} label={item.name} value={plural(item.count, 'episode')} detail={`avg ${item.averageSeverity}/10 · max ${item.maxSeverity}/10 · last ${item.lastDate}`} tone={item.maxSeverity >= 7 ? 'danger' : item.maxSeverity >= 4 ? 'warning' : 'default'} onOpen={() => setSymptom(item.name)} />
          ))}
        </MetricRow>
      )}

      <Panel title="Timeline" icon={Thermometer} description="Symptoms next to medication changes, skipped doses, out-of-range readings and visits." bodyClassName="p-0">
        {events.length === 0 ? (
          <EmptyPanel title={data.symptoms.length ? 'Nothing in this range' : 'No symptoms logged'} description={data.symptoms.length ? 'Pick a longer range or another symptom.' : 'Log an episode with its severity, duration and triggers.'} />
        ) : (
          <div className="divide-y divide-border">
            {days.map((day) => (
              <section key={day} aria-label={day} className="px-3 py-2">
                <h4 className="mb-1 font-mono text-xs text-muted-foreground">{day}</h4>
                <ListRows>
                  {events.filter((event) => event.date === day).map((event) => (
                    <ListRow
                      key={event.id}
                      title={event.time ? `${event.time} · ${event.title}` : event.title}
                      detail={event.detail}
                      onOpen={event.kind === 'symptom' ? () => setOpenId(event.id) : undefined}
                      leading={<Badge variant={TONE_VARIANT[event.tone]} className="w-20 justify-center">{KIND_LABEL[event.kind]}</Badge>}
                    />
                  ))}
                </ListRows>
              </section>
            ))}
          </div>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open ? when(open) : undefined}
        badges={open && <Badge variant={open.severity >= 7 ? 'destructive' : open.severity >= 4 ? 'warning' : 'secondary'}>{open.severity}/10</Badge>}
        renderEdit={(current, setCurrent) => <SymptomFields draft={current} setDraft={setCurrent} names={names} />}
        onSave={(next) => persist((current) => ({ ...current, symptoms: current.symptoms.map((item) => item.id === next.id ? { ...next, name: next.name.trim() || item.name } : item) }))}
        actions={open && <ConfirmDelete itemName={`${open.name} on ${when(open)}`} itemLabel="symptom entry" onDelete={() => { persist((current) => ({ ...current, symptoms: current.symptoms.filter((item) => item.id !== open.id) })); setOpenId(null); }} />}
      >
        {open && (
          <FactGrid>
            <Fact label="Severity" value={`${open.severity}/10`} emphasis />
            <Fact label="Duration" value={open.durationMinutes === undefined ? undefined : formatDuration(open.durationMinutes)} />
            <Fact label="Location" value={open.location} />
            <Fact label="Triggers" value={open.triggers.join(', ')} />
            <Fact label="Notes" value={open.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>
    </div>
  );
}

// ── Appointments ───────────────────────────────────────────────────────────

interface LinkedRecord { id: string; title: string; }

const blankAppointment = (today: string): Appointment => ({ id: newHealthId('appt'), title: '', date: today, status: 'Planned', providerName: '', questions: [], bring: [] });

function AppointmentFields({ draft, setDraft, people, places }: { draft: Appointment; setDraft: (next: Appointment) => void; people: LinkedRecord[]; places: LinkedRecord[] }) {
  return (
    <>
      <FieldGroup legend="Visit" columns={2}>
        <Field label="Title" className="sm:col-span-2"><Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="GP check-up" /></Field>
        <Field label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></Field>
        <Field label="Time"><Input type="time" value={draft.time ?? ''} onChange={(event) => setDraft({ ...draft, time: event.target.value || undefined })} /></Field>
        <Choice label="Day block" hint="Shows the visit in the calendar." value={draft.blockId} clearable clearLabel="Not in calendar" placeholder="Not in calendar" options={DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }))} onChange={(blockId) => setDraft({ ...draft, blockId: (blockId || undefined) as DayBlockId | undefined })} />
        <Choice label="Status" value={draft.status} options={APPOINTMENT_STATUSES} onChange={(status) => setDraft({ ...draft, status: status as Appointment['status'] })} />
        <Field label="Reason" className="sm:col-span-2"><Input value={draft.reason ?? ''} onChange={(event) => setDraft({ ...draft, reason: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="Provider" columns={2}>
        {people.length > 0 && (
          <Choice
            label="Personal CRM contact"
            value={draft.providerRecordId}
            clearable
            clearLabel="Not linked"
            placeholder="Not linked"
            options={people.map((person) => ({ value: person.id, label: person.title }))}
            onChange={(id) => setDraft({ ...draft, providerRecordId: id || undefined, providerName: id && !draft.providerName ? people.find((person) => person.id === id)?.title ?? '' : draft.providerName })}
          />
        )}
        <Field label="Provider name"><Input value={draft.providerName} onChange={(event) => setDraft({ ...draft, providerName: event.target.value })} placeholder="Dr. Weber" /></Field>
        {places.length > 0 && (
          <Choice
            label="Practice (Places Library)"
            value={draft.placeRecordId}
            clearable
            clearLabel="Not linked"
            placeholder="Not linked"
            options={places.map((place) => ({ value: place.id, label: place.title }))}
            onChange={(id) => setDraft({ ...draft, placeRecordId: id || undefined, location: id && !draft.location ? places.find((place) => place.id === id)?.title : draft.location })}
          />
        )}
        <Field label="Location"><Input value={draft.location ?? ''} onChange={(event) => setDraft({ ...draft, location: event.target.value || undefined })} /></Field>
      </FieldGroup>
      <FieldGroup legend="After the visit" columns={2}>
        <Field label="Outcome" className="sm:col-span-2"><Textarea rows={2} value={draft.outcome ?? ''} onChange={(event) => setDraft({ ...draft, outcome: event.target.value || undefined })} /></Field>
        <Field label="Referral"><Input value={draft.referral ?? ''} onChange={(event) => setDraft({ ...draft, referral: event.target.value || undefined })} placeholder="Cardiology" /></Field>
        <Field label="Follow-up by"><Input type="date" value={draft.followUpDate ?? ''} onChange={(event) => setDraft({ ...draft, followUpDate: event.target.value || undefined })} /></Field>
      </FieldGroup>
    </>
  );
}

function Checklist({ label, items, onChange }: { label: string; items: HealthChecklistItem[]; onChange: (next: HealthChecklistItem[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    if (!draft.trim()) return;
    onChange([...items, { id: newHealthId('check'), title: draft.trim(), done: false }]);
    setDraft('');
  };
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-xs font-medium text-muted-foreground">{label}</h4>
      {items.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet.</p>}
      {items.map((item) => (
        <div key={item.id} className="flex items-center gap-2">
          <Checkbox checked={item.done} onCheckedChange={(checked) => onChange(items.map((entry) => entry.id === item.id ? { ...entry, done: checked === true } : entry))} aria-label={`Mark “${item.title}” ${item.done ? 'open' : 'done'}`} />
          <span className={cn('min-w-0 flex-1 text-sm', item.done && 'text-muted-foreground line-through')}>{item.title}</span>
          <button type="button" aria-label={`Remove “${item.title}”`} className="text-muted-foreground hover:text-destructive" onClick={() => onChange(items.filter((entry) => entry.id !== item.id))}><Trash2 className="size-3.5" /></button>
        </div>
      ))}
      <div className="flex gap-1.5">
        <Input value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && add()} className="h-8" aria-label={`Add to ${label.toLowerCase()}`} placeholder="Add…" />
        <Button type="button" size="icon-sm" variant="outline" aria-label={`Add to ${label.toLowerCase()}`} onClick={add}><Plus className="size-4" /></Button>
      </div>
    </div>
  );
}

function useLinkedRecords(): { people: LinkedRecord[]; places: LinkedRecord[] } {
  const collections = useLifeCollections(['personal-crm', 'places-library']);
  return useMemo(() => ({
    people: (collections['personal-crm']?.records ?? []).map((record) => ({ id: record.id, title: record.title })).sort((a, b) => a.title.localeCompare(b.title)),
    places: (collections['places-library']?.records ?? []).map((record) => ({ id: record.id, title: record.title })).sort((a, b) => a.title.localeCompare(b.title)),
  }), [collections]);
}

function AppointmentsTab({ data, persist, today }: { data: HealthTrackerData; persist: Persist; today: string }) {
  const { people, places } = useLinkedRecords();
  const [draft, setDraft] = useState(() => blankAppointment(today));
  const [filter, setFilter] = useState<'Planned' | 'Done' | 'Cancelled' | 'all'>('Planned');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const filtered = data.appointments
    .filter((item) => (filter === 'all' || item.status === filter) && (!query.trim() || [item.title, item.providerName, item.location ?? '', item.reason ?? ''].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a, b) => filter === 'Planned' ? when(a).localeCompare(when(b)) : when(b).localeCompare(when(a)));
  const open = data.appointments.find((item) => item.id === openId) ?? null;
  const patch = (id: string, update: Partial<Appointment>) => persist((current) => ({ ...current, appointments: current.appointments.map((item) => item.id === id ? { ...item, ...update } : item) }));
  const add = () => {
    if (!draft.title.trim() || !draft.date) return;
    if (persist((current) => ({ ...current, appointments: [...current.appointments, { ...draft, title: draft.title.trim(), providerName: draft.providerName.trim() }] }))) setDraft(blankAppointment(today));
  };
  const count = (status: string) => status === 'all' ? data.appointments.length : data.appointments.filter((item) => item.status === status).length;
  const personName = (id?: string) => people.find((person) => person.id === id)?.title;
  const placeName = (id?: string) => places.find((place) => place.id === id)?.title;

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <PopoverEditor title="Add appointment">
          <AppointmentFields draft={draft} setDraft={setDraft} people={people} places={places} />
          <Button onClick={add} disabled={!draft.title.trim() || !draft.date}><Plus className="size-4" aria-hidden="true" />Add appointment</Button>
        </PopoverEditor>
        <SearchInput value={query} onChange={setQuery} placeholder="Search appointments…" label="Search appointments" />
        <FilterChips label="Filter appointments" value={filter} onChange={setFilter} options={[...APPOINTMENT_STATUSES.map((status) => ({ value: status, label: status, count: count(status) })), { value: 'all' as const, label: 'All', count: count('all') }]} />
      </Toolbar>

      <Panel title="Appointments" icon={Stethoscope} bodyClassName="p-0">
        {filtered.length === 0 ? (
          <EmptyPanel title={data.appointments.length ? 'No appointments match' : 'No appointments yet'} description={data.appointments.length ? 'Try another search or status.' : 'Add a visit to prepare questions and get a summary of what changed since the last one.'} />
        ) : (
          <ListRows>
            {filtered.map((item) => {
              const prep = [...item.questions, ...item.bring];
              return (
                <ListRow
                  key={item.id}
                  title={item.title}
                  onOpen={() => setOpenId(item.id)}
                  muted={item.status === 'Cancelled'}
                  detail={[when(item), item.providerName, item.location].filter(Boolean).join(' · ')}
                  meta={
                    <>
                      {item.status === 'Planned' && prep.length > 0 && <Badge variant="outline">{prep.filter((entry) => entry.done).length}/{prep.length} prep</Badge>}
                      {item.status === 'Done' && item.followUpDate && !item.followUpId && <Badge variant="warning">Follow-up</Badge>}
                      <Badge variant={item.status === 'Done' ? 'success' : item.status === 'Cancelled' ? 'outline' : 'info'}>{item.status}</Badge>
                    </>
                  }
                />
              );
            })}
          </ListRows>
        )}
      </Panel>

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.title ?? ''}
        subtitle={open ? [when(open), open.providerName].filter(Boolean).join(' · ') : undefined}
        badges={open && <Badge variant={open.status === 'Done' ? 'success' : open.status === 'Cancelled' ? 'outline' : 'info'}>{open.status}</Badge>}
        renderEdit={(current, setCurrent) => <AppointmentFields draft={current} setDraft={setCurrent} people={people} places={places} />}
        onSave={(next) => persist((current) => ({ ...current, appointments: current.appointments.map((item) => item.id === next.id ? { ...next, title: next.title.trim() || item.title } : item) }))}
        contentClassName="sm:max-w-3xl"
        actions={open && (
          <>
            {open.status === 'Planned' && <Button type="button" variant="outline" onClick={() => patch(open.id, { status: 'Done' })}>Mark done</Button>}
            {open.followUpDate && !open.followUpId && (
              <Button type="button" variant="outline" onClick={() => { let created: Appointment | undefined; if (persist((current) => { const result = scheduleFollowUp(current, open.id); created = result.followUp; return result.data; }) && created) setOpenId(created.id); }}>
                Create follow-up
              </Button>
            )}
            <ConfirmDelete itemName={open.title} itemLabel="appointment" onDelete={() => { persist((current) => ({ ...current, appointments: current.appointments.filter((item) => item.id !== open.id) })); setOpenId(null); }} />
          </>
        )}
      >
        {open && (
          <div className="flex flex-col gap-5">
            <FactGrid>
              <Fact label="Provider" value={[open.providerName, personName(open.providerRecordId) && personName(open.providerRecordId) !== open.providerName ? `(${personName(open.providerRecordId)})` : ''].filter(Boolean).join(' ')} />
              <Fact label="Location" value={[open.location, placeName(open.placeRecordId) && placeName(open.placeRecordId) !== open.location ? `(${placeName(open.placeRecordId)})` : ''].filter(Boolean).join(' ')} />
              <Fact label="Reason" value={open.reason} wide />
              {open.status === 'Done' && <Fact label="Outcome" value={open.outcome} wide emphasis />}
              <Fact label="Referral" value={open.referral} />
              <Fact label="Follow-up by" value={open.followUpDate ? `${open.followUpDate}${open.followUpId ? ' · booked' : ''}` : undefined} />
            </FactGrid>
            <div className="grid gap-4 sm:grid-cols-2">
              <Checklist label="Questions to ask" items={open.questions} onChange={(questions) => patch(open.id, { questions })} />
              <Checklist label="What to bring" items={open.bring} onChange={(bring) => patch(open.id, { bring })} />
            </div>
            <VisitBrief data={data} appointment={open} today={today} />
          </div>
        )}
      </RecordSheet>
    </div>
  );
}

function BriefSection({ title, children }: { title: string; children: ReactNode }) {
  return <section><h5 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h5>{children}</section>;
}

function VisitBrief({ data, appointment, today }: { data: HealthTrackerData; appointment: Appointment; today: string }) {
  const brief = appointmentBrief(data, appointment, today);
  const empty = !brief.measurements.length && !brief.symptoms.length && !brief.medications.length && !brief.conditions.length && !brief.allergies.length;
  return (
    <Panel
      title="Visit brief"
      icon={ClipboardList}
      description={`${brief.since} → ${brief.until} · ${brief.previous ? `since your last visit with ${brief.previous.providerName || 'this provider'} (${brief.previous.date})` : 'last 90 days (no earlier visit with this provider)'}`}
    >
      {empty ? (
        <p className="text-sm text-muted-foreground">Nothing recorded in this window yet.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {brief.measurements.length > 0 && (
            <BriefSection title="Measurements">
              <ul className="space-y-1 text-sm">
                {brief.measurements.map((item) => (
                  <li key={item.metric.id} className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{item.metric.name}</span>
                    <span className="tabular-nums">{formatReading(item.metric, item.latest)}</span>
                    <ReadingBadge status={item.status} />
                    <span className="text-xs text-muted-foreground">{plural(item.count, 'reading')}{item.outOfRange ? `, ${item.outOfRange} out of range` : ''}</span>
                  </li>
                ))}
              </ul>
            </BriefSection>
          )}
          {brief.symptoms.length > 0 && (
            <BriefSection title="Symptoms">
              <ul className="space-y-1 text-sm">
                {brief.symptoms.map((item) => <li key={item.name}><span className="font-medium">{item.name}</span> · {plural(item.count, 'episode')} · avg {item.averageSeverity}/10, max {item.maxSeverity}/10 · last {item.lastDate}</li>)}
              </ul>
            </BriefSection>
          )}
          {brief.medications.length > 0 && (
            <BriefSection title="Medications">
              <ul className="space-y-1 text-sm">
                {brief.medications.map(({ medication, adherence }) => (
                  <li key={medication.id}>
                    <span className="font-medium">{medication.name}</span> {medication.dosage}
                    {!medication.asNeeded && adherence.percent !== null && <> · {adherence.percent}% adherence{adherence.skipped + adherence.missed ? ` (${adherence.skipped} skipped, ${adherence.missed} unlogged)` : ''}</>}
                    {medication.asNeeded && <> · {plural(data.doses.filter((dose) => dose.medicationId === medication.id && dose.date >= brief.since && dose.date <= brief.until && dose.status !== 'Skipped').length, 'dose')} as needed</>}
                  </li>
                ))}
              </ul>
            </BriefSection>
          )}
          {(brief.conditions.length > 0 || brief.allergies.length > 0) && (
            <BriefSection title="Conditions & allergies">
              <ul className="space-y-1 text-sm">
                {brief.conditions.map((item) => <li key={item.id}>{item.name} · {item.status.toLowerCase()}</li>)}
                {brief.allergies.map((item) => <li key={item.id}>Allergy: {item.substance}{item.reaction ? ` (${item.reaction})` : ''} · {item.severity.toLowerCase()}</li>)}
              </ul>
            </BriefSection>
          )}
        </div>
      )}
    </Panel>
  );
}

// ── Profile ────────────────────────────────────────────────────────────────

interface SectionProps<T extends { id: string }> {
  title: string;
  icon: typeof HeartPulse;
  itemLabel: string;
  items: T[];
  blank: () => T;
  valid: (item: T) => boolean;
  name: (item: T) => string;
  detail: (item: T) => string | undefined;
  meta?: (item: T) => ReactNode;
  facts: (item: T) => ReactNode;
  fields: (draft: T, setDraft: (next: T) => void) => ReactNode;
  save: (items: T[]) => boolean;
  empty: string;
}

function ProfileSection<T extends { id: string }>({ title, icon, itemLabel, items, blank, valid, name, detail, meta, facts, fields, save, empty }: SectionProps<T>) {
  const [draft, setDraft] = useState(blank);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = items.find((item) => item.id === openId) ?? null;
  return (
    <Panel
      title={title}
      icon={icon}
      bodyClassName="p-0"
      actions={
        <PopoverEditor title={`Add ${itemLabel}`}>
          {fields(draft, setDraft)}
          <Button onClick={() => { if (valid(draft) && save([...items, draft])) setDraft(blank()); }} disabled={!valid(draft)}><Plus className="size-4" aria-hidden="true" />Add {itemLabel}</Button>
        </PopoverEditor>
      }
    >
      {items.length === 0 ? <EmptyPanel title={empty} /> : (
        <ListRows>
          {items.map((item) => <ListRow key={item.id} title={name(item)} detail={detail(item)} meta={meta?.(item)} onOpen={() => setOpenId(item.id)} />)}
        </ListRows>
      )}
      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open ? name(open) : ''}
        renderEdit={fields}
        onSave={(next) => valid(next) && save(items.map((item) => item.id === next.id ? next : item))}
        actions={open && <ConfirmDelete itemName={name(open)} itemLabel={itemLabel} onDelete={() => { save(items.filter((item) => item.id !== open.id)); setOpenId(null); }} />}
      >
        {open && <FactGrid>{facts(open)}</FactGrid>}
      </RecordSheet>
    </Panel>
  );
}

function ProfileTab({ data, persist, today }: { data: HealthTrackerData; persist: Persist; today: string }) {
  const profile = data.profile;
  const saveProfile = <K extends keyof HealthProfile>(key: K, value: HealthProfile[K]) => persist((current) => ({ ...current, profile: { ...current.profile, [key]: value } }));
  const alerts = new Map(boosterAlerts(profile, today).map((alert) => [alert.vaccination.id, alert]));

  return (
    <div className="flex flex-col gap-4">
      <Panel title="Basics" icon={IdCard}>
        <div className="max-w-xs">
          <Choice label="Blood type" value={profile.bloodType} clearable clearLabel="Unknown" placeholder="Unknown" options={BLOOD_TYPES} onChange={(bloodType) => saveProfile('bloodType', bloodType || undefined)} />
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <ProfileSection<Allergy>
          title="Allergies & intolerances" icon={HeartPulse} itemLabel="allergy" items={profile.allergies} empty="No allergies recorded"
          blank={() => ({ id: newHealthId('allergy'), substance: '', severity: 'Unknown' })}
          valid={(item) => !!item.substance.trim()}
          name={(item) => item.substance} detail={(item) => item.reaction}
          meta={(item) => <Badge variant={item.severity === 'Severe' ? 'destructive' : item.severity === 'Moderate' ? 'warning' : 'outline'}>{item.severity}</Badge>}
          facts={(item) => <><Fact label="Reaction" value={item.reaction} /><Fact label="Severity" value={item.severity} emphasis /></>}
          fields={(draft, setDraft) => (
            <FieldGroup legend="Allergy" columns={2}>
              <Field label="Substance"><Input value={draft.substance} onChange={(event) => setDraft({ ...draft, substance: event.target.value })} placeholder="Penicillin" /></Field>
              <Choice label="Severity" value={draft.severity} options={ALLERGY_SEVERITIES} onChange={(severity) => setDraft({ ...draft, severity: severity as Allergy['severity'] })} />
              <Field label="Reaction" className="sm:col-span-2"><Input value={draft.reaction ?? ''} onChange={(event) => setDraft({ ...draft, reaction: event.target.value || undefined })} placeholder="Hives" /></Field>
            </FieldGroup>
          )}
          save={(allergies) => saveProfile('allergies', allergies.map((item) => ({ ...item, substance: item.substance.trim() })))}
        />

        <ProfileSection<Condition>
          title="Conditions" icon={Activity} itemLabel="condition" items={profile.conditions} empty="No conditions recorded"
          blank={() => ({ id: newHealthId('condition'), name: '', status: 'Active' })}
          valid={(item) => !!item.name.trim()}
          name={(item) => item.name} detail={(item) => [item.diagnosedOn && `since ${item.diagnosedOn}`, item.notes].filter(Boolean).join(' · ') || undefined}
          meta={(item) => <Badge variant={item.status === 'Resolved' ? 'outline' : item.status === 'Managed' ? 'success' : 'warning'}>{item.status}</Badge>}
          facts={(item) => <><Fact label="Status" value={item.status} emphasis /><Fact label="Diagnosed" value={item.diagnosedOn} /><Fact label="Notes" value={item.notes} wide /></>}
          fields={(draft, setDraft) => (
            <FieldGroup legend="Condition" columns={2}>
              <Field label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Asthma" /></Field>
              <Choice label="Status" value={draft.status} options={CONDITION_STATUSES} onChange={(status) => setDraft({ ...draft, status: status as Condition['status'] })} />
              <Field label="Diagnosed on"><Input type="date" value={draft.diagnosedOn ?? ''} onChange={(event) => setDraft({ ...draft, diagnosedOn: event.target.value || undefined })} /></Field>
              <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
            </FieldGroup>
          )}
          save={(conditions) => saveProfile('conditions', conditions.map((item) => ({ ...item, name: item.name.trim() })))}
        />

        <ProfileSection<Vaccination>
          title="Vaccinations" icon={Stethoscope} itemLabel="vaccination" items={[...profile.vaccinations].sort((a, b) => b.date.localeCompare(a.date))} empty="No vaccinations recorded"
          blank={() => ({ id: newHealthId('vax'), vaccine: '', date: today })}
          valid={(item) => !!item.vaccine.trim() && !!item.date}
          name={(item) => item.vaccine} detail={(item) => [item.date, item.dose, item.boosterDue && `booster ${item.boosterDue}`].filter(Boolean).join(' · ')}
          meta={(item) => { const alert = alerts.get(item.id); return alert ? <Badge variant={alert.overdue ? 'destructive' : 'warning'}>{alert.overdue ? 'Booster overdue' : 'Booster due'}</Badge> : null; }}
          facts={(item) => <><Fact label="Date" value={item.date} /><Fact label="Dose" value={item.dose} /><Fact label="Booster due" value={item.boosterDue} emphasis={alerts.has(item.id)} /><Fact label="Batch" value={item.batch} /><Fact label="Notes" value={item.notes} wide /></>}
          fields={(draft, setDraft) => (
            <FieldGroup legend="Vaccination" columns={2}>
              <Field label="Vaccine"><Input value={draft.vaccine} onChange={(event) => setDraft({ ...draft, vaccine: event.target.value })} placeholder="Tetanus/diphtheria" /></Field>
              <Field label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></Field>
              <Field label="Dose"><Input value={draft.dose ?? ''} onChange={(event) => setDraft({ ...draft, dose: event.target.value || undefined })} placeholder="Booster, 2 of 3…" /></Field>
              <Field label="Booster due"><Input type="date" value={draft.boosterDue ?? ''} onChange={(event) => setDraft({ ...draft, boosterDue: event.target.value || undefined })} /></Field>
              <Field label="Batch"><Input value={draft.batch ?? ''} onChange={(event) => setDraft({ ...draft, batch: event.target.value || undefined })} /></Field>
              <Field label="Notes"><Input value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
            </FieldGroup>
          )}
          save={(vaccinations) => saveProfile('vaccinations', vaccinations.map((item) => ({ ...item, vaccine: item.vaccine.trim() })))}
        />

        <ProfileSection<Insurance>
          title="Insurance" icon={IdCard} itemLabel="insurance" items={profile.insurance} empty="No insurance recorded"
          blank={() => ({ id: newHealthId('insurance'), provider: '' })}
          valid={(item) => !!item.provider.trim()}
          name={(item) => item.provider} detail={(item) => [item.policyNumber, item.phone].filter(Boolean).join(' · ') || undefined}
          facts={(item) => <><Fact label="Policy / member number" value={item.policyNumber} emphasis /><Fact label="Phone" value={item.phone} /><Fact label="Notes" value={item.notes} wide /></>}
          fields={(draft, setDraft) => (
            <FieldGroup legend="Insurance" columns={2}>
              <Field label="Provider"><Input value={draft.provider} onChange={(event) => setDraft({ ...draft, provider: event.target.value })} placeholder="TK, AOK…" /></Field>
              <Field label="Policy / member number"><Input value={draft.policyNumber ?? ''} onChange={(event) => setDraft({ ...draft, policyNumber: event.target.value || undefined })} /></Field>
              <Field label="Phone"><Input value={draft.phone ?? ''} onChange={(event) => setDraft({ ...draft, phone: event.target.value || undefined })} /></Field>
              <Field label="Notes"><Input value={draft.notes ?? ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value || undefined })} /></Field>
            </FieldGroup>
          )}
          save={(insurance) => saveProfile('insurance', insurance.map((item) => ({ ...item, provider: item.provider.trim() })))}
        />
      </div>
    </div>
  );
}
