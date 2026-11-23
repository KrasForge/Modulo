import { randomId } from '../../lib/randomId';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { addDays } from './planner';

/**
 * Health Tracker store: measurement series, medication schedules and dose
 * logs, a symptom diary, appointments with prep and follow-up, and a slowly
 * changing health profile (allergies, conditions, vaccinations, insurance).
 *
 * Everything derived — adherence, pills left, refill dates, booster alerts,
 * out-of-range flags, visit briefs — is computed from the logs rather than
 * stored, so undoing a dose or editing a reading can never leave a stale
 * counter behind.
 */

export const HEALTH_TRACKER_NAMESPACE = 'health-tracker';
export const HEALTH_TRACKER_SCHEMA = 'modulo.workspace.health-tracker';

export interface HealthMetric {
  id: string;
  name: string;
  unit: string;
  /** Set for paired readings such as blood pressure (e.g. "Systolic"). */
  primaryLabel?: string;
  /** Presence makes the metric paired (e.g. "Diastolic"). */
  secondaryLabel?: string;
  /** Personal target range, e.g. the one a clinician gave. Never defaulted. */
  low?: number;
  high?: number;
  secondaryLow?: number;
  secondaryHigh?: number;
  archived: boolean;
}

export interface HealthReading {
  id: string;
  metricId: string;
  date: string;
  time?: string;
  value: number;
  secondary?: number;
  note?: string;
}

export const FOOD_TIMINGS = ['Any time', 'With food', 'Before food', 'Without food'] as const;
export type FoodTiming = typeof FOOD_TIMINGS[number];

export interface Medication {
  id: string;
  name: string;
  dosage: string;
  /** Scheduled dose times, "HH:mm", sorted. Empty for as-needed medication. */
  doseTimes: string[];
  asNeeded: boolean;
  foodTiming: FoodTiming;
  startDate: string;
  endDate?: string;
  active: boolean;
  /** Pills, puffs, ml… taken per dose. Used for stock tracking. */
  unitsPerDose: number;
  /** Stock on hand when last counted. Undefined disables refill tracking. */
  stock?: number;
  stockCountedOn?: string;
  /** Flag a refill this many days before the stock runs out. */
  refillLeadDays: number;
  prescriber?: string;
  notes?: string;
}

export const DOSE_STATUSES = ['Taken', 'Late', 'Skipped'] as const;
export type DoseStatus = typeof DOSE_STATUSES[number];

export interface DoseLog {
  id: string;
  medicationId: string;
  date: string;
  /** The scheduled "HH:mm" slot, or `prn-<id>` for an as-needed dose. */
  slot: string;
  status: DoseStatus;
  loggedAt: string;
}

export interface SymptomEntry {
  id: string;
  name: string;
  date: string;
  time?: string;
  /** 0 (none) to 10 (worst imaginable). */
  severity: number;
  durationMinutes?: number;
  location?: string;
  triggers: string[];
  notes?: string;
}

export const APPOINTMENT_STATUSES = ['Planned', 'Done', 'Cancelled'] as const;
export type AppointmentStatus = typeof APPOINTMENT_STATUSES[number];

export interface HealthChecklistItem { id: string; title: string; done: boolean; }

export interface Appointment {
  id: string;
  title: string;
  date: string;
  time?: string;
  blockId?: DayBlockId;
  status: AppointmentStatus;
  providerName: string;
  /** Personal CRM record for the clinician. */
  providerRecordId?: string;
  /** Places Library record for the practice. */
  placeRecordId?: string;
  location?: string;
  reason?: string;
  questions: HealthChecklistItem[];
  bring: HealthChecklistItem[];
  outcome?: string;
  referral?: string;
  followUpDate?: string;
  /** Set once a follow-up appointment was created from this one. */
  followUpId?: string;
}

export const ALLERGY_SEVERITIES = ['Mild', 'Moderate', 'Severe', 'Unknown'] as const;
export type AllergySeverity = typeof ALLERGY_SEVERITIES[number];
export interface Allergy { id: string; substance: string; reaction?: string; severity: AllergySeverity; }

export const CONDITION_STATUSES = ['Active', 'Managed', 'Resolved'] as const;
export type ConditionStatus = typeof CONDITION_STATUSES[number];
export interface Condition { id: string; name: string; diagnosedOn?: string; status: ConditionStatus; notes?: string; }

export interface Vaccination { id: string; vaccine: string; date: string; dose?: string; boosterDue?: string; batch?: string; notes?: string; }

export interface Insurance { id: string; provider: string; policyNumber?: string; phone?: string; notes?: string; }

export const BLOOD_TYPES = ['A+', 'A−', 'B+', 'B−', 'AB+', 'AB−', '0+', '0−'] as const;

export interface HealthProfile {
  bloodType?: string;
  allergies: Allergy[];
  conditions: Condition[];
  vaccinations: Vaccination[];
  insurance: Insurance[];
}

export interface HealthTrackerData {
  version: 1;
  metrics: HealthMetric[];
  readings: HealthReading[];
  medications: Medication[];
  doses: DoseLog[];
  symptoms: SymptomEntry[];
  appointments: Appointment[];
  profile: HealthProfile;
}

export const emptyHealthProfile = (): HealthProfile => ({ allergies: [], conditions: [], vaccinations: [], insurance: [] });
export const emptyHealthTracker = (): HealthTrackerData => ({
  version: 1, metrics: [], readings: [], medications: [], doses: [], symptoms: [], appointments: [], profile: emptyHealthProfile(),
});

export type HealthIdPrefix = 'metric' | 'reading' | 'med' | 'dose' | 'symptom' | 'appt' | 'check' | 'allergy' | 'condition' | 'vax' | 'insurance';
export const newHealthId = (prefix: HealthIdPrefix): string => `${prefix}-${randomId()}`;

/** Units only — target ranges are personal and deliberately left blank. */
export const METRIC_PRESETS: ReadonlyArray<Omit<HealthMetric, 'id' | 'archived'>> = [
  { name: 'Weight', unit: 'kg' },
  { name: 'Blood pressure', unit: 'mmHg', primaryLabel: 'Systolic', secondaryLabel: 'Diastolic' },
  { name: 'Resting heart rate', unit: 'bpm' },
  { name: 'Blood glucose', unit: 'mg/dL' },
  { name: 'Body temperature', unit: '°C' },
  { name: 'Sleep', unit: 'h' },
];

// ── Parsing ────────────────────────────────────────────────────────────────

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const optionalText = (value: unknown): string | undefined => text(value).trim() || undefined;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const date = (value: unknown): string => DATE.test(text(value)) ? text(value) : '';
const optionalDate = (value: unknown): string | undefined => date(value) || undefined;
const optionalTime = (value: unknown): string | undefined => TIME.test(text(value)) ? text(value) : undefined;
const finite = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};
const oneOf = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => options.includes(value as T) ? value as T : fallback;
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()) : [];
const blockId = (value: unknown): DayBlockId | undefined => DAY_BLOCKS.some((block) => block.id === value) ? value as DayBlockId : undefined;
const checklist = (value: unknown): HealthChecklistItem[] => list(value)
  .filter((item) => text(item.id) && text(item.title).trim())
  .map((item) => ({ id: text(item.id), title: text(item.title).trim(), done: item.done === true }));

export function parseHealthTracker(value: unknown): HealthTrackerData {
  const raw = object(value);
  const metrics: HealthMetric[] = list(raw.metrics).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
    id: text(item.id), name: text(item.name).trim(), unit: text(item.unit).trim(),
    primaryLabel: optionalText(item.primaryLabel), secondaryLabel: optionalText(item.secondaryLabel),
    low: finite(item.low), high: finite(item.high), secondaryLow: finite(item.secondaryLow), secondaryHigh: finite(item.secondaryHigh),
    archived: item.archived === true,
  }));
  const metricIds = new Set(metrics.map((metric) => metric.id));
  const readings: HealthReading[] = list(raw.readings)
    .filter((item) => text(item.id) && metricIds.has(text(item.metricId)) && date(item.date) && finite(item.value) !== undefined)
    .map((item) => ({
      id: text(item.id), metricId: text(item.metricId), date: date(item.date), time: optionalTime(item.time),
      value: finite(item.value)!, secondary: finite(item.secondary), note: optionalText(item.note),
    }));
  const medications: Medication[] = list(raw.medications).filter((item) => text(item.id) && text(item.name).trim()).map((item) => {
    const stock = finite(item.stock);
    return {
      id: text(item.id), name: text(item.name).trim(), dosage: text(item.dosage).trim(),
      doseTimes: [...new Set(strings(item.doseTimes).filter((time) => TIME.test(time)))].sort(),
      asNeeded: item.asNeeded === true,
      foodTiming: oneOf(FOOD_TIMINGS, item.foodTiming, 'Any time'),
      startDate: date(item.startDate) || '1970-01-01',
      endDate: optionalDate(item.endDate),
      active: item.active !== false,
      unitsPerDose: Math.max(0, finite(item.unitsPerDose) ?? 1),
      stock: stock === undefined ? undefined : Math.max(0, stock),
      stockCountedOn: stock === undefined ? undefined : optionalDate(item.stockCountedOn),
      refillLeadDays: Math.max(0, Math.round(finite(item.refillLeadDays) ?? 7)),
      prescriber: optionalText(item.prescriber), notes: optionalText(item.notes),
    };
  });
  const medicationIds = new Set(medications.map((medication) => medication.id));
  const doses: DoseLog[] = list(raw.doses)
    .filter((item) => text(item.id) && medicationIds.has(text(item.medicationId)) && date(item.date) && text(item.slot) && DOSE_STATUSES.includes(item.status as DoseStatus))
    .map((item) => ({ id: text(item.id), medicationId: text(item.medicationId), date: date(item.date), slot: text(item.slot), status: item.status as DoseStatus, loggedAt: text(item.loggedAt) }));
  const symptoms: SymptomEntry[] = list(raw.symptoms).filter((item) => text(item.id) && text(item.name).trim() && date(item.date)).map((item) => {
    const duration = finite(item.durationMinutes);
    return {
      id: text(item.id), name: text(item.name).trim(), date: date(item.date), time: optionalTime(item.time),
      severity: Math.max(0, Math.min(10, Math.round(finite(item.severity) ?? 0))),
      durationMinutes: duration === undefined ? undefined : Math.max(0, Math.round(duration)),
      location: optionalText(item.location), triggers: strings(item.triggers), notes: optionalText(item.notes),
    };
  });
  const appointments: Appointment[] = list(raw.appointments).filter((item) => text(item.id) && text(item.title).trim() && date(item.date)).map((item) => ({
    id: text(item.id), title: text(item.title).trim(), date: date(item.date), time: optionalTime(item.time), blockId: blockId(item.blockId),
    status: oneOf(APPOINTMENT_STATUSES, item.status, 'Planned'),
    providerName: text(item.providerName).trim(), providerRecordId: optionalText(item.providerRecordId), placeRecordId: optionalText(item.placeRecordId),
    location: optionalText(item.location), reason: optionalText(item.reason),
    questions: checklist(item.questions), bring: checklist(item.bring),
    outcome: optionalText(item.outcome), referral: optionalText(item.referral), followUpDate: optionalDate(item.followUpDate), followUpId: optionalText(item.followUpId),
  }));
  const profile = object(raw.profile);
  return {
    version: 1, metrics, readings, medications, doses, symptoms, appointments,
    profile: {
      bloodType: optionalText(profile.bloodType),
      allergies: list(profile.allergies).filter((item) => text(item.id) && text(item.substance).trim()).map((item) => ({
        id: text(item.id), substance: text(item.substance).trim(), reaction: optionalText(item.reaction), severity: oneOf(ALLERGY_SEVERITIES, item.severity, 'Unknown'),
      })),
      conditions: list(profile.conditions).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
        id: text(item.id), name: text(item.name).trim(), diagnosedOn: optionalDate(item.diagnosedOn), status: oneOf(CONDITION_STATUSES, item.status, 'Active'), notes: optionalText(item.notes),
      })),
      vaccinations: list(profile.vaccinations).filter((item) => text(item.id) && text(item.vaccine).trim() && date(item.date)).map((item) => ({
        id: text(item.id), vaccine: text(item.vaccine).trim(), date: date(item.date), dose: optionalText(item.dose), boosterDue: optionalDate(item.boosterDue), batch: optionalText(item.batch), notes: optionalText(item.notes),
      })),
      insurance: list(profile.insurance).filter((item) => text(item.id) && text(item.provider).trim()).map((item) => ({
        id: text(item.id), provider: text(item.provider).trim(), policyNumber: optionalText(item.policyNumber), phone: optionalText(item.phone), notes: optionalText(item.notes),
      })),
    },
  };
}

// ── Shared helpers ─────────────────────────────────────────────────────────

const stamp = (item: { date: string; time?: string }): string => `${item.date}T${item.time ?? '00:00'}`;
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const datesFrom = (from: string, to: string): string[] => {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
};

/** Delete a medication together with its dose history. */
export function removeMedication(data: HealthTrackerData, id: string): HealthTrackerData {
  return { ...data, medications: data.medications.filter((item) => item.id !== id), doses: data.doses.filter((dose) => dose.medicationId !== id) };
}

/** Delete a metric together with its readings. */
export function removeMetric(data: HealthTrackerData, id: string): HealthTrackerData {
  return { ...data, metrics: data.metrics.filter((item) => item.id !== id), readings: data.readings.filter((reading) => reading.metricId !== id) };
}

// ── Measurements ───────────────────────────────────────────────────────────

export type ReadingStatus = 'low' | 'high' | 'in-range' | 'no-range';

const rangeStatus = (value: number | undefined, low?: number, high?: number): ReadingStatus => {
  if (value === undefined || (low === undefined && high === undefined)) return 'no-range';
  if (low !== undefined && value < low) return 'low';
  if (high !== undefined && value > high) return 'high';
  return 'in-range';
};

/** A paired reading is out of range when either half is. High wins over low. */
export function readingStatus(metric: HealthMetric, reading: Pick<HealthReading, 'value' | 'secondary'>): ReadingStatus {
  const primary = rangeStatus(reading.value, metric.low, metric.high);
  const secondary = metric.secondaryLabel ? rangeStatus(reading.secondary, metric.secondaryLow, metric.secondaryHigh) : 'no-range';
  if (primary === 'high' || secondary === 'high') return 'high';
  if (primary === 'low' || secondary === 'low') return 'low';
  if (primary === 'in-range' || secondary === 'in-range') return 'in-range';
  return 'no-range';
}

export const isOutOfRange = (status: ReadingStatus): boolean => status === 'low' || status === 'high';

/** Oldest to newest. */
export function metricReadings(data: HealthTrackerData, metricId: string): HealthReading[] {
  return data.readings.filter((reading) => reading.metricId === metricId).sort((a, b) => stamp(a).localeCompare(stamp(b)));
}

export function latestReading(data: HealthTrackerData, metricId: string): HealthReading | undefined {
  return metricReadings(data, metricId).at(-1);
}

export function formatReading(metric: HealthMetric, reading: Pick<HealthReading, 'value' | 'secondary'>): string {
  const value = metric.secondaryLabel && reading.secondary !== undefined ? `${reading.value}/${reading.secondary}` : `${reading.value}`;
  return metric.unit ? `${value} ${metric.unit}` : value;
}

export function formatRange(low?: number, high?: number): string | undefined {
  if (low !== undefined && high !== undefined) return `${low}–${high}`;
  if (low !== undefined) return `≥ ${low}`;
  if (high !== undefined) return `≤ ${high}`;
  return undefined;
}

export interface MetricSummary {
  metric: HealthMetric;
  latest?: HealthReading;
  status: ReadingStatus;
  /** Change of the primary value against the previous reading. */
  delta?: number;
  count: number;
}

export function metricSummary(data: HealthTrackerData, metric: HealthMetric): MetricSummary {
  const readings = metricReadings(data, metric.id);
  const latest = readings.at(-1);
  const previous = readings.at(-2);
  return {
    metric, latest, count: readings.length,
    status: latest ? readingStatus(metric, latest) : 'no-range',
    delta: latest && previous ? Math.round((latest.value - previous.value) * 100) / 100 : undefined,
  };
}

// ── Medications ────────────────────────────────────────────────────────────

export function medicationRunsOn(medication: Medication, day: string): boolean {
  return medication.active && day >= medication.startDate && (!medication.endDate || day <= medication.endDate);
}

/** Scheduled dose slots on a day. As-needed medication has none. */
export function scheduledSlots(medication: Medication, day: string): string[] {
  return !medication.asNeeded && medicationRunsOn(medication, day) ? medication.doseTimes : [];
}

export function doseFor(data: HealthTrackerData, medicationId: string, day: string, slot: string): DoseLog | undefined {
  return data.doses.find((dose) => dose.medicationId === medicationId && dose.date === day && dose.slot === slot);
}

/** Record, change or (with `null`) clear the outcome of one dose slot. */
export function setDose(data: HealthTrackerData, medicationId: string, day: string, slot: string, status: DoseStatus | null, now = new Date()): HealthTrackerData {
  const others = data.doses.filter((dose) => !(dose.medicationId === medicationId && dose.date === day && dose.slot === slot));
  if (!status) return { ...data, doses: others };
  const existing = doseFor(data, medicationId, day, slot);
  return { ...data, doses: [...others, { id: existing?.id ?? newHealthId('dose'), medicationId, date: day, slot, status, loggedAt: now.toISOString() }] };
}

/** Log an as-needed dose. Each one gets its own slot. */
export function logAsNeededDose(data: HealthTrackerData, medicationId: string, day: string, now = new Date()): HealthTrackerData {
  const id = newHealthId('dose');
  return { ...data, doses: [...data.doses, { id, medicationId, date: day, slot: `prn-${id}`, status: 'Taken', loggedAt: now.toISOString() }] };
}

export interface Adherence {
  /** Slots that are due by now: every past slot, plus today's slots already logged. */
  scheduled: number;
  taken: number;
  late: number;
  skipped: number;
  missed: number;
  /** Taken + late over scheduled, rounded; null when nothing was due. */
  percent: number | null;
}

/**
 * Adherence over [from, to], never looking past `today`. A past slot with no
 * log counts as missed; today's unlogged slots are still pending, not missed.
 */
export function medicationAdherence(data: HealthTrackerData, medication: Medication, from: string, to: string, today: string): Adherence {
  const result: Adherence = { scheduled: 0, taken: 0, late: 0, skipped: 0, missed: 0, percent: null };
  const end = to < today ? to : today;
  if (from > end) return result;
  for (const day of datesFrom(from, end)) {
    for (const slot of scheduledSlots(medication, day)) {
      const dose = doseFor(data, medication.id, day, slot);
      if (!dose) {
        if (day < today) { result.scheduled += 1; result.missed += 1; }
        continue;
      }
      result.scheduled += 1;
      if (dose.status === 'Taken') result.taken += 1;
      else if (dose.status === 'Late') result.late += 1;
      else result.skipped += 1;
    }
  }
  result.percent = result.scheduled ? Math.round(((result.taken + result.late) / result.scheduled) * 100) : null;
  return result;
}

export interface RefillStatus {
  remaining: number;
  /** Units used per day: from the schedule, or the last 30 days of as-needed use. */
  dailyUse: number;
  daysLeft: number | null;
  runsOutOn?: string;
  refillBy?: string;
  due: boolean;
}

/** Stock left = last count − units of every dose taken since that count. */
export function refillStatus(data: HealthTrackerData, medication: Medication, today: string): RefillStatus | null {
  if (medication.stock === undefined) return null;
  const countedOn = medication.stockCountedOn ?? medication.startDate;
  const used = data.doses.filter((dose) => dose.medicationId === medication.id && dose.status !== 'Skipped' && dose.date >= countedOn).length * medication.unitsPerDose;
  const remaining = Math.max(0, Math.round((medication.stock - used) * 100) / 100);
  let dailyUse = medication.unitsPerDose * medication.doseTimes.length;
  if (medication.asNeeded) {
    const since = addDays(today, -29);
    dailyUse = data.doses.filter((dose) => dose.medicationId === medication.id && dose.status !== 'Skipped' && dose.date >= since && dose.date <= today).length * medication.unitsPerDose / 30;
  }
  if (!medication.active || dailyUse <= 0) return { remaining, dailyUse, daysLeft: null, due: medication.active && remaining <= 0 };
  const daysLeft = Math.floor(remaining / dailyUse);
  const runsOutOn = addDays(today, daysLeft);
  const refillBy = addDays(runsOutOn, -medication.refillLeadDays);
  // No refill needed for a course that ends before the stock does.
  const due = refillBy <= today && !(medication.endDate && medication.endDate < runsOutOn);
  return { remaining, dailyUse, daysLeft, runsOutOn, refillBy, due };
}

/** Record a refill: the new count becomes the stock baseline from today. */
export function recordRefill(data: HealthTrackerData, medicationId: string, newStock: number, today: string): HealthTrackerData {
  return { ...data, medications: data.medications.map((item) => item.id === medicationId ? { ...item, stock: Math.max(0, newStock), stockCountedOn: today } : item) };
}

export interface DoseSlot { medication: Medication; slot: string; dose?: DoseLog; }

export function dosesOn(data: HealthTrackerData, day: string): DoseSlot[] {
  return data.medications
    .flatMap((medication) => scheduledSlots(medication, day).map((slot) => ({ medication, slot, dose: doseFor(data, medication.id, day, slot) })))
    .sort((a, b) => a.slot.localeCompare(b.slot) || a.medication.name.localeCompare(b.medication.name));
}

// ── Symptoms & timeline ────────────────────────────────────────────────────

export function symptomNames(data: HealthTrackerData): string[] {
  return [...new Set(data.symptoms.map((symptom) => symptom.name))].sort((a, b) => a.localeCompare(b));
}

export type TimelineKind = 'symptom' | 'medication-start' | 'medication-stop' | 'dose-skipped' | 'reading' | 'appointment';
export interface TimelineEvent {
  id: string;
  date: string;
  time?: string;
  kind: TimelineKind;
  title: string;
  detail?: string;
  tone: 'default' | 'warning' | 'danger' | 'info' | 'success';
}

export interface TimelineOptions {
  from: string;
  to: string;
  /** Only this symptom's entries (other event kinds are kept for context). */
  symptom?: string;
  /** Include in-range readings too; by default only out-of-range ones show. */
  allReadings?: boolean;
}

/**
 * One chronological stream across the store, newest first — so a symptom
 * that started days after a new medication, a missed dose or an
 * out-of-range reading shows up next to it.
 */
export function healthTimeline(data: HealthTrackerData, options: TimelineOptions): TimelineEvent[] {
  const within = (day: string) => day >= options.from && day <= options.to;
  const events: TimelineEvent[] = [];
  for (const symptom of data.symptoms) {
    if (!within(symptom.date) || (options.symptom && symptom.name !== options.symptom)) continue;
    const parts = [`severity ${symptom.severity}/10`, symptom.durationMinutes !== undefined ? formatDuration(symptom.durationMinutes) : '', symptom.location ?? '', symptom.triggers.length ? `triggers: ${symptom.triggers.join(', ')}` : ''].filter(Boolean);
    events.push({ id: symptom.id, date: symptom.date, time: symptom.time, kind: 'symptom', title: symptom.name, detail: parts.join(' · '), tone: symptom.severity >= 7 ? 'danger' : symptom.severity >= 4 ? 'warning' : 'default' });
  }
  for (const medication of data.medications) {
    if (within(medication.startDate)) events.push({ id: `${medication.id}-start`, date: medication.startDate, kind: 'medication-start', title: `Started ${medication.name}`, detail: medication.dosage || undefined, tone: 'info' });
    if (medication.endDate && within(medication.endDate)) events.push({ id: `${medication.id}-stop`, date: medication.endDate, kind: 'medication-stop', title: `Stopped ${medication.name}`, detail: medication.dosage || undefined, tone: 'info' });
  }
  for (const dose of data.doses) {
    if (dose.status !== 'Skipped' || !within(dose.date)) continue;
    const medication = data.medications.find((item) => item.id === dose.medicationId);
    events.push({ id: dose.id, date: dose.date, time: dose.slot.startsWith('prn-') ? undefined : dose.slot, kind: 'dose-skipped', title: `Skipped ${medication?.name ?? 'dose'}`, tone: 'warning' });
  }
  for (const reading of data.readings) {
    if (!within(reading.date)) continue;
    const metric = data.metrics.find((item) => item.id === reading.metricId);
    if (!metric) continue;
    const status = readingStatus(metric, reading);
    if (!options.allReadings && !isOutOfRange(status)) continue;
    events.push({ id: reading.id, date: reading.date, time: reading.time, kind: 'reading', title: `${metric.name} ${formatReading(metric, reading)}`, detail: isOutOfRange(status) ? `${status === 'high' ? 'Above' : 'Below'} target range` : reading.note, tone: isOutOfRange(status) ? 'danger' : 'default' });
  }
  for (const appointment of data.appointments) {
    if (!within(appointment.date) || appointment.status === 'Cancelled') continue;
    events.push({ id: appointment.id, date: appointment.date, time: appointment.time, kind: 'appointment', title: appointment.title, detail: [appointment.providerName, appointment.outcome].filter(Boolean).join(' · ') || undefined, tone: appointment.status === 'Done' ? 'success' : 'info' });
  }
  return events.sort((a, b) => stamp(b).localeCompare(stamp(a)) || a.id.localeCompare(b.id));
}

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export interface SymptomSummary { name: string; count: number; maxSeverity: number; averageSeverity: number; lastDate: string; }

export function summarizeSymptoms(symptoms: SymptomEntry[]): SymptomSummary[] {
  const groups = new Map<string, SymptomEntry[]>();
  for (const symptom of symptoms) groups.set(symptom.name, [...(groups.get(symptom.name) ?? []), symptom]);
  return [...groups.entries()].map(([name, entries]) => ({
    name,
    count: entries.length,
    maxSeverity: Math.max(...entries.map((entry) => entry.severity)),
    averageSeverity: Math.round((entries.reduce((sum, entry) => sum + entry.severity, 0) / entries.length) * 10) / 10,
    lastDate: entries.map((entry) => entry.date).sort().at(-1)!,
  })).sort((a, b) => b.lastDate.localeCompare(a.lastDate) || a.name.localeCompare(b.name));
}

// ── Appointments ───────────────────────────────────────────────────────────

const sameProvider = (a: Appointment, b: Appointment): boolean =>
  a.providerRecordId && b.providerRecordId
    ? a.providerRecordId === b.providerRecordId
    : !!a.providerName && a.providerName.toLowerCase() === b.providerName.toLowerCase();

/** Brief window starts at the last completed visit with this provider, or 90 days back. */
export function previousVisit(data: HealthTrackerData, appointment: Appointment): Appointment | undefined {
  return data.appointments
    .filter((item) => item.id !== appointment.id && item.status === 'Done' && item.date < appointment.date && sameProvider(item, appointment))
    .sort((a, b) => stamp(b).localeCompare(stamp(a)))[0];
}

export interface AppointmentBrief {
  since: string;
  until: string;
  previous?: Appointment;
  measurements: Array<{ metric: HealthMetric; latest: HealthReading; status: ReadingStatus; count: number; outOfRange: number }>;
  symptoms: SymptomSummary[];
  medications: Array<{ medication: Medication; adherence: Adherence }>;
  conditions: Condition[];
  allergies: Allergy[];
}

/** What changed since the last visit with this provider — the prep sheet for the next one. */
export function appointmentBrief(data: HealthTrackerData, appointment: Appointment, today: string): AppointmentBrief {
  const previous = previousVisit(data, appointment);
  const since = previous ? addDays(previous.date, 1) : addDays(appointment.date, -90);
  const until = appointment.date < today ? appointment.date : today;
  const inWindow = (day: string) => day >= since && day <= until;
  const measurements = data.metrics.flatMap((metric) => {
    const readings = metricReadings(data, metric.id).filter((reading) => inWindow(reading.date));
    const latest = readings.at(-1);
    if (!latest) return [];
    return [{ metric, latest, status: readingStatus(metric, latest), count: readings.length, outOfRange: readings.filter((reading) => isOutOfRange(readingStatus(metric, reading))).length }];
  });
  const medications = data.medications
    .filter((medication) => medication.startDate <= until && (!medication.endDate || medication.endDate >= since) && (medication.active || medication.endDate))
    .map((medication) => ({ medication, adherence: medicationAdherence(data, medication, since, until, today) }));
  return {
    since, until, previous, measurements, medications,
    symptoms: summarizeSymptoms(data.symptoms.filter((symptom) => inWindow(symptom.date))),
    conditions: data.profile.conditions.filter((condition) => condition.status !== 'Resolved'),
    allergies: data.profile.allergies,
  };
}

/** Create the follow-up visit an appointment asked for, once. */
export function scheduleFollowUp(data: HealthTrackerData, appointmentId: string): { data: HealthTrackerData; followUp?: Appointment } {
  const source = data.appointments.find((item) => item.id === appointmentId);
  if (!source?.followUpDate || source.followUpId) return { data };
  const followUp: Appointment = {
    id: newHealthId('appt'), title: `Follow-up: ${source.title}`, date: source.followUpDate, blockId: source.blockId, status: 'Planned',
    providerName: source.providerName, providerRecordId: source.providerRecordId, placeRecordId: source.placeRecordId, location: source.location,
    reason: source.outcome ? `Follow-up on: ${source.outcome}` : source.reason, questions: [], bring: [],
  };
  return {
    followUp,
    data: { ...data, appointments: [...data.appointments.map((item) => item.id === source.id ? { ...item, followUpId: followUp.id } : item), followUp] },
  };
}

export function upcomingAppointments(data: HealthTrackerData, today: string, horizonDays = 14): Appointment[] {
  const until = addDays(today, horizonDays);
  return data.appointments.filter((item) => item.status === 'Planned' && item.date >= today && item.date <= until).sort((a, b) => stamp(a).localeCompare(stamp(b)));
}

// ── Profile ────────────────────────────────────────────────────────────────

export interface BoosterAlert { vaccination: Vaccination; due: string; overdue: boolean; }

/**
 * Booster reminders from the most recent record of each vaccine — a newer
 * dose supersedes the booster date on an older one.
 */
export function boosterAlerts(profile: HealthProfile, today: string, horizonDays = 60): BoosterAlert[] {
  const latest = new Map<string, Vaccination>();
  for (const vaccination of profile.vaccinations) {
    const key = vaccination.vaccine.toLowerCase();
    const current = latest.get(key);
    if (!current || vaccination.date > current.date) latest.set(key, vaccination);
  }
  const horizon = addDays(today, horizonDays);
  return [...latest.values()]
    .filter((vaccination) => vaccination.boosterDue && vaccination.boosterDue <= horizon)
    .map((vaccination) => ({ vaccination, due: vaccination.boosterDue!, overdue: vaccination.boosterDue! < today }))
    .sort((a, b) => a.due.localeCompare(b.due));
}

// ── Overview ───────────────────────────────────────────────────────────────

export interface HealthAttention {
  id: string;
  tab: 'measurements' | 'medications' | 'appointments' | 'profile';
  tone: 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
}

export function healthAttention(data: HealthTrackerData, today: string): HealthAttention[] {
  const items: HealthAttention[] = [];
  for (const medication of data.medications) {
    const refill = refillStatus(data, medication, today);
    if (refill?.due) {
      items.push({
        id: `refill-${medication.id}`, tab: 'medications', tone: refill.remaining <= 0 ? 'danger' : 'warning', title: `Refill ${medication.name}`,
        detail: refill.remaining <= 0 ? 'Out of stock' : `${refill.remaining} left · runs out ${refill.runsOutOn}`,
      });
    }
  }
  const missedYesterday = data.medications.filter((medication) => medicationAdherence(data, medication, addDays(today, -1), addDays(today, -1), today).missed > 0);
  if (missedYesterday.length) items.push({ id: 'missed-yesterday', tab: 'medications', tone: 'warning', title: 'Unlogged doses yesterday', detail: missedYesterday.map((item) => item.name).join(', ') });
  for (const metric of data.metrics.filter((item) => !item.archived)) {
    const summary = metricSummary(data, metric);
    if (summary.latest && isOutOfRange(summary.status)) {
      items.push({ id: `metric-${metric.id}`, tab: 'measurements', tone: 'danger', title: `${metric.name} ${summary.status === 'high' ? 'above' : 'below'} range`, detail: `${formatReading(metric, summary.latest)} on ${summary.latest.date}` });
    }
  }
  for (const alert of boosterAlerts(data.profile, today)) {
    items.push({ id: `booster-${alert.vaccination.id}`, tab: 'profile', tone: alert.overdue ? 'danger' : 'warning', title: `${alert.vaccination.vaccine} booster ${alert.overdue ? 'overdue' : 'due'}`, detail: `Due ${alert.due}` });
  }
  for (const appointment of upcomingAppointments(data, today, 7)) {
    const open = appointment.questions.filter((item) => !item.done).length + appointment.bring.filter((item) => !item.done).length;
    items.push({ id: `appt-${appointment.id}`, tab: 'appointments', tone: 'info', title: appointment.title, detail: `${appointment.date}${appointment.time ? ` ${appointment.time}` : ''}${appointment.providerName ? ` · ${appointment.providerName}` : ''}${open ? ` · ${open} prep item${open === 1 ? '' : 's'} open` : ''}` });
  }
  for (const appointment of data.appointments.filter((item) => item.status === 'Done' && item.followUpDate && !item.followUpId)) {
    items.push({ id: `followup-${appointment.id}`, tab: 'appointments', tone: 'warning', title: `Book follow-up: ${appointment.title}`, detail: `Wanted by ${appointment.followUpDate}` });
  }
  return items;
}

export { daysBetween as healthDaysBetween };
