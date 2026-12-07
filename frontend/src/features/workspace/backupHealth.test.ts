import { describe, expect, it } from 'vitest';
import { BACKUP_HEALTH_CONTRACT, backupAge, backupHealthState, parseBackupHealth } from './backupHealth';

const entry = {
  assetId: 'asset-paperless-pi5', owner: 'ik', observedAt: '2026-12-07T19:44:03Z', lastSuccess: '2026-12-07T19:15:34+01:00',
  ageSeconds: 5309, capacityKiB: 46685420, integrity: 'ok', failureState: 'none',
  lastRestoreTest: { status: 'passed', observedAt: '2026-12-07', evidenceRef: 'task:REC-VAULT-11' },
};
const parse = (patch = {}) => parseBackupHealth({ contract: BACKUP_HEALTH_CONTRACT, assets: [{ ...entry, ...patch }] })[0];
const now = Date.parse('2026-12-07T20:15:34Z');

describe('backup health', () => {
  it('reads the published contract and rejects anything else', () => {
    expect(parse().restore.status).toBe('passed');
    expect(parseBackupHealth({ contract: 'other', assets: [entry] })).toEqual([]);
    expect(parseBackupHealth(undefined)).toEqual([]);
  });

  it('is healthy only when fresh, successful and intact', () => {
    expect(backupHealthState(parse(), now)).toEqual({ healthy: true, label: 'Healthy' });
    expect(backupHealthState(parse({ failureState: 'offsite-failed' }), now)).toEqual({ healthy: false, label: 'offsite failed' });
    expect(backupHealthState(parse({ integrity: 'surprise' }), now).label).toBe('integrity unknown');
    expect(backupHealthState(parse(), now + 86_400_000)).toEqual({ healthy: false, label: 'Not reporting' });
  });

  it('computes age from the last success', () => {
    expect(backupAge(parse(), now)).toBe('2h ago');
    expect(backupAge(parse({ lastSuccess: '' }), now)).toBe('never');
  });
});
