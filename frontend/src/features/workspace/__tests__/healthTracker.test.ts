import { describe, expect, it } from 'vitest';
import {
  appointmentBrief,
  boosterAlerts,
  dosesOn,
  emptyHealthTracker,
  healthAttention,
  healthTimeline,
  logAsNeededDose,
  medicationAdherence,
  metricSummary,
  parseHealthTracker,
  readingStatus,
  recordRefill,
  refillStatus,
  removeMedication,
  scheduleFollowUp,
  setDose,
  type Appointment,
  type HealthMetric,
  type HealthTrackerData,
  type Medication,
} from '../healthTracker';

const bp: HealthMetric = { id: 'bp', name: 'Blood pressure', unit: 'mmHg', primaryLabel: 'Systolic', secondaryLabel: 'Diastolic', low: 90, high: 130, secondaryLow: 60, secondaryHigh: 85, archived: false };
const med = (overrides: Partial<Medication> = {}): Medication => ({
  id: 'm1', name: 'Ramipril', dosage: '5 mg', doseTimes: ['08:00', '20:00'], asNeeded: false, foodTiming: 'Any time',
  startDate: '2026-11-01', active: true, unitsPerDose: 1, refillLeadDays: 7, ...overrides,
});
const appt = (overrides: Partial<Appointment> = {}): Appointment => ({
  id: 'a1', title: 'GP check-up', date: '2026-11-30', status: 'Planned', providerName: 'Dr. Weber', questions: [], bring: [], ...overrides,
});
const withData = (patch: Partial<HealthTrackerData>): HealthTrackerData => ({ ...emptyHealthTracker(), ...patch });

describe('health tracker parsing', () => {
  it('keeps valid records, drops orphans and clamps values', () => {
    const parsed = parseHealthTracker({
      metrics: [bp, { id: '', name: 'nameless' }],
      readings: [
        { id: 'r1', metricId: 'bp', date: '2026-11-20', time: '07:30', value: '128', secondary: 82 },
        { id: 'r2', metricId: 'missing', date: '2026-11-20', value: 1 },
        { id: 'r3', metricId: 'bp', date: 'yesterday', value: 1 },
        { id: 'r4', metricId: 'bp', date: '2026-11-20', value: 'abc' },
      ],
      medications: [{ id: 'm1', name: 'Ramipril', doseTimes: ['20:00', '08:00', '8am', '08:00'], unitsPerDose: -2, refillLeadDays: 3.6, startDate: '2026-11-01' }],
      doses: [{ id: 'd1', medicationId: 'm1', date: '2026-11-02', slot: '08:00', status: 'Taken' }, { id: 'd2', medicationId: 'gone', date: '2026-11-02', slot: '08:00', status: 'Taken' }, { id: 'd3', medicationId: 'm1', date: '2026-11-02', slot: '20:00', status: 'Maybe' }],
      symptoms: [{ id: 's1', name: 'Headache', date: '2026-11-03', severity: 14, triggers: ['screen', '', 3] }],
      appointments: [{ id: 'a1', title: 'GP', date: '2026-11-30', status: 'Unknown', questions: [{ id: 'q', title: 'Dose?' }, { title: 'no id' }] }],
      profile: { bloodType: 'A+', allergies: [{ id: 'al', substance: 'Penicillin', severity: 'Deadly' }], vaccinations: [{ id: 'v', vaccine: 'Tetanus', date: '2020-05-01', boosterDue: '2030-05-01' }] },
    });
    expect(parsed.metrics.map((item) => item.id)).toEqual(['bp']);
    expect(parsed.readings).toEqual([{ id: 'r1', metricId: 'bp', date: '2026-11-20', time: '07:30', value: 128, secondary: 82, note: undefined }]);
    expect(parsed.medications[0]).toMatchObject({ doseTimes: ['08:00', '20:00'], unitsPerDose: 0, refillLeadDays: 4, active: true, foodTiming: 'Any time' });
    expect(parsed.doses.map((item) => item.id)).toEqual(['d1']);
    expect(parsed.symptoms[0]).toMatchObject({ severity: 10, triggers: ['screen'] });
    expect(parsed.appointments[0]).toMatchObject({ status: 'Planned', questions: [{ id: 'q', title: 'Dose?', done: false }] });
    expect(parsed.profile.allergies[0].severity).toBe('Unknown');
    expect(parsed.profile.vaccinations).toHaveLength(1);
  });

  it('recovers from corrupt storage', () => {
    expect(parseHealthTracker('nope')).toEqual(emptyHealthTracker());
    expect(parseHealthTracker({ metrics: 'x', profile: [] })).toEqual(emptyHealthTracker());
  });

  it('round-trips through JSON', () => {
    const data = withData({ metrics: [bp], readings: [{ id: 'r', metricId: 'bp', date: '2026-11-01', value: 120, secondary: 80 }], medications: [med({ stock: 30, stockCountedOn: '2026-11-01' })] });
    expect(parseHealthTracker(JSON.parse(JSON.stringify(data)))).toEqual(parseHealthTracker(data));
  });
});

describe('measurements', () => {
  it('flags either half of a paired reading out of range', () => {
    expect(readingStatus(bp, { value: 120, secondary: 80 })).toBe('in-range');
    expect(readingStatus(bp, { value: 120, secondary: 90 })).toBe('high');
    expect(readingStatus(bp, { value: 85, secondary: 70 })).toBe('low');
    expect(readingStatus({ ...bp, low: undefined, high: undefined, secondaryLow: undefined, secondaryHigh: undefined }, { value: 200 })).toBe('no-range');
  });

  it('summarizes the latest reading and change in time order', () => {
    const data = withData({ metrics: [bp], readings: [
      { id: 'r2', metricId: 'bp', date: '2026-11-21', time: '07:00', value: 140, secondary: 88 },
      { id: 'r1', metricId: 'bp', date: '2026-11-20', value: 128, secondary: 82 },
    ] });
    expect(metricSummary(data, bp)).toMatchObject({ count: 2, status: 'high', delta: 12, latest: { id: 'r2' } });
  });
});

describe('medications', () => {
  it('computes adherence with missed past slots and pending today', () => {
    let data = withData({ medications: [med()] });
    data = setDose(data, 'm1', '2026-11-01', '08:00', 'Taken');
    data = setDose(data, 'm1', '2026-11-01', '20:00', 'Late');
    data = setDose(data, 'm1', '2026-11-02', '08:00', 'Skipped');
    data = setDose(data, 'm1', '2026-11-03', '08:00', 'Taken');
    const result = medicationAdherence(data, data.medications[0], '2026-11-01', '2026-11-30', '2026-11-03');
    // 11-01: 2 logged · 11-02: skipped + missed · 11-03 (today): 1 logged, 20:00 pending
    expect(result).toEqual({ scheduled: 5, taken: 2, late: 1, skipped: 1, missed: 1, percent: 60 });
  });

  it('replaces and clears a slot without duplicating it', () => {
    let data = withData({ medications: [med()] });
    data = setDose(data, 'm1', '2026-11-01', '08:00', 'Taken');
    data = setDose(data, 'm1', '2026-11-01', '08:00', 'Late');
    expect(data.doses).toHaveLength(1);
    expect(data.doses[0].status).toBe('Late');
    expect(dosesOn(data, '2026-11-01').map((slot) => [slot.slot, slot.dose?.status])).toEqual([['08:00', 'Late'], ['20:00', undefined]]);
    expect(setDose(data, 'm1', '2026-11-01', '08:00', null).doses).toEqual([]);
  });

  it('derives stock and refill date from logged doses', () => {
    let data = withData({ medications: [med({ stock: 20, stockCountedOn: '2026-11-01' })] });
    for (const day of ['2026-11-01', '2026-11-02', '2026-11-03']) {
      data = setDose(data, 'm1', day, '08:00', 'Taken');
      data = setDose(data, 'm1', day, '20:00', day === '2026-11-02' ? 'Skipped' : 'Taken');
    }
    const status = refillStatus(data, data.medications[0], '2026-11-03')!;
    expect(status).toMatchObject({ remaining: 15, dailyUse: 2, daysLeft: 7, runsOutOn: '2026-11-10', refillBy: '2026-11-03', due: true });
    const refilled = recordRefill(data, 'm1', 60, '2026-11-03');
    expect(refillStatus(refilled, refilled.medications[0], '2026-11-03')).toMatchObject({ remaining: 58, due: false });
  });

  it('does not ask for a refill for a course that ends first', () => {
    const data = withData({ medications: [med({ stock: 4, stockCountedOn: '2026-11-01', endDate: '2026-11-02' })] });
    expect(refillStatus(data, data.medications[0], '2026-11-01')?.due).toBe(false);
  });

  it('estimates as-needed use from the last 30 days', () => {
    let data = withData({ medications: [med({ asNeeded: true, doseTimes: [], stock: 10, stockCountedOn: '2026-11-01' })] });
    for (let index = 0; index < 6; index += 1) data = logAsNeededDose(data, 'm1', '2026-11-10');
    expect(dosesOn(data, '2026-11-10')).toEqual([]);
    expect(refillStatus(data, data.medications[0], '2026-11-20')).toMatchObject({ remaining: 4, dailyUse: 0.2, daysLeft: 20 });
  });

  it('cascades dose history on delete', () => {
    const data = setDose(withData({ medications: [med()] }), 'm1', '2026-11-01', '08:00', 'Taken');
    expect(removeMedication(data, 'm1')).toMatchObject({ medications: [], doses: [] });
  });
});

describe('timeline', () => {
  it('interleaves symptoms with medication changes, skipped doses and out-of-range readings', () => {
    let data = withData({
      metrics: [bp],
      readings: [{ id: 'ok', metricId: 'bp', date: '2026-11-04', value: 120, secondary: 80 }, { id: 'hi', metricId: 'bp', date: '2026-11-05', value: 150, secondary: 95 }],
      medications: [med({ startDate: '2026-11-02' })],
      symptoms: [{ id: 's1', name: 'Dizziness', date: '2026-11-05', time: '10:00', severity: 7, triggers: ['standing up'] }, { id: 's2', name: 'Cough', date: '2026-11-06', severity: 2, triggers: [] }],
    });
    data = setDose(data, 'm1', '2026-11-03', '08:00', 'Skipped');
    const events = healthTimeline(data, { from: '2026-11-01', to: '2026-11-30', symptom: 'Dizziness' });
    expect(events.map((event) => [event.date, event.kind])).toEqual([
      ['2026-11-05', 'symptom'], ['2026-11-05', 'reading'], ['2026-11-03', 'dose-skipped'], ['2026-11-02', 'medication-start'],
    ]);
    expect(events[0]).toMatchObject({ tone: 'danger', detail: 'severity 7/10 · triggers: standing up' });
    expect(healthTimeline(data, { from: '2026-11-01', to: '2026-11-30', allReadings: true }).some((event) => event.id === 'ok')).toBe(true);
  });
});

describe('appointments', () => {
  it('builds a brief since the last visit with the same provider', () => {
    let data = withData({
      metrics: [bp],
      readings: [
        { id: 'old', metricId: 'bp', date: '2026-10-01', value: 160, secondary: 100 },
        { id: 'r1', metricId: 'bp', date: '2026-11-10', value: 135, secondary: 84 },
        { id: 'r2', metricId: 'bp', date: '2026-11-20', value: 125, secondary: 80 },
      ],
      medications: [med()],
      symptoms: [{ id: 's1', name: 'Headache', date: '2026-11-12', severity: 5, triggers: [] }, { id: 's2', name: 'Headache', date: '2026-11-14', severity: 3, triggers: [] }],
      appointments: [appt({ id: 'prev', title: 'GP', date: '2026-10-15', status: 'Done', providerName: 'dr. weber' }), appt({ id: 'other', date: '2026-11-05', status: 'Done', providerName: 'Dr. Other' }), appt()],
      profile: { allergies: [], conditions: [{ id: 'c', name: 'Hypertension', status: 'Managed' }, { id: 'c2', name: 'Flu', status: 'Resolved' }], vaccinations: [], insurance: [] },
    });
    data = setDose(data, 'm1', '2026-11-01', '08:00', 'Taken');
    const brief = appointmentBrief(data, data.appointments[2], '2026-11-23');
    expect(brief).toMatchObject({ since: '2026-10-16', until: '2026-11-23', previous: { id: 'prev' } });
    expect(brief.measurements).toEqual([expect.objectContaining({ count: 2, outOfRange: 1, status: 'in-range', latest: expect.objectContaining({ id: 'r2' }) })]);
    expect(brief.symptoms).toEqual([{ name: 'Headache', count: 2, maxSeverity: 5, averageSeverity: 4, lastDate: '2026-11-14' }]);
    expect(brief.medications[0].adherence.taken).toBe(1);
    expect(brief.conditions.map((item) => item.name)).toEqual(['Hypertension']);
  });

  it('falls back to a 90-day window without a previous visit', () => {
    expect(appointmentBrief(withData({ appointments: [appt()] }), appt(), '2026-11-23').since).toBe('2026-09-01');
  });

  it('creates a follow-up once and links it', () => {
    const data = withData({ appointments: [appt({ status: 'Done', followUpDate: '2027-02-01', outcome: 'Raise dose', providerRecordId: 'crm-1' })] });
    const first = scheduleFollowUp(data, 'a1');
    expect(first.followUp).toMatchObject({ date: '2027-02-01', status: 'Planned', providerName: 'Dr. Weber', providerRecordId: 'crm-1', reason: 'Follow-up on: Raise dose' });
    expect(first.data.appointments[0].followUpId).toBe(first.followUp!.id);
    expect(scheduleFollowUp(first.data, 'a1').followUp).toBeUndefined();
  });
});

describe('profile and attention', () => {
  it('uses only the latest dose of each vaccine for booster alerts', () => {
    const profile = { allergies: [], conditions: [], insurance: [], vaccinations: [
      { id: 'v1', vaccine: 'Tetanus', date: '2016-01-01', boosterDue: '2026-01-01' },
      { id: 'v2', vaccine: 'tetanus', date: '2026-02-01', boosterDue: '2036-02-01' },
      { id: 'v3', vaccine: 'Influenza', date: '2025-10-01', boosterDue: '2026-10-01' },
      { id: 'v4', vaccine: 'TBE', date: '2023-12-01', boosterDue: '2026-12-15' },
    ] };
    expect(boosterAlerts(profile, '2026-11-23').map((alert) => [alert.vaccination.id, alert.overdue])).toEqual([['v3', true], ['v4', false]]);
  });

  it('collects refills, missed doses, out-of-range readings, boosters and appointments', () => {
    const data = withData({
      metrics: [bp],
      readings: [{ id: 'r', metricId: 'bp', date: '2026-11-22', value: 150, secondary: 90 }],
      medications: [med({ stock: 2, stockCountedOn: '2026-11-22' })],
      appointments: [appt({ date: '2026-11-25', questions: [{ id: 'q', title: 'Side effects?', done: false }] }), appt({ id: 'done', status: 'Done', date: '2026-11-01', followUpDate: '2027-01-01' })],
      profile: { allergies: [], conditions: [], insurance: [], vaccinations: [{ id: 'v', vaccine: 'Influenza', date: '2025-10-01', boosterDue: '2026-10-01' }] },
    });
    expect(healthAttention(data, '2026-11-23').map((item) => item.id)).toEqual(['refill-m1', 'missed-yesterday', 'metric-bp', 'booster-v', 'appt-a1', 'followup-done']);
  });
});
