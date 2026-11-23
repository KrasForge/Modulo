import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { FINANCE_NAMESPACE, FINANCE_SCHEMA, emptyFinance, type FinanceData } from './finance';
import { decryptWith, deriveVaultKey, isVaulted, openFinance, parseFinanceStored, sealFinance, type FinanceStored, type VaultKey } from './financeVault';
import { useServerWorkspaceStore } from './useWorkspaceStore';

/**
 * One finance store behind all Money tabs. When the vault is on, the server
 * record is ciphertext and the decrypted data lives only in this module for
 * the session, so unlocking once unlocks every tab until "Lock" or reload.
 */

interface Session { vaultKey: VaultKey; data: FinanceData; ct: string; }
let session: Session | null = null;
const listeners = new Set<() => void>();
const publish = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => session;

/** Test hook: forget the unlocked session. */
export const resetFinanceSession = (): void => { session = null; publish(); };

export type FinanceUpdate = (current: FinanceData) => FinanceData;
export interface FinanceState {
  status: 'loading' | 'open' | 'locked';
  vaulted: boolean;
  data: FinanceData;
  persist: (update: FinanceUpdate) => boolean;
  unlock: (passphrase: string) => Promise<void>;
  lock: () => void;
  enableVault: (passphrase: string) => Promise<void>;
  disableVault: () => boolean;
}

export function useFinanceStore() {
  return useServerWorkspaceStore<FinanceStored>(FINANCE_NAMESPACE, 'data', FINANCE_SCHEMA, emptyFinance(), parseFinanceStored, undefined, 'Finance');
}

export function useFinance(): FinanceState {
  const [stored, setStored, ready] = useFinanceStore();
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const vaulted = isVaulted(stored);

  // Another device (or tab) re-encrypted the record: decrypt it with the session key.
  useEffect(() => {
    if (!isVaulted(stored) || !current || current.ct === stored.vault.ct) return;
    let live = true;
    void decryptWith(stored, current.vaultKey).then((data) => {
      if (live && session === current) { session = { ...current, data, ct: stored.vault.ct }; publish(); }
    }).catch(() => { if (live && session === current) { session = null; publish(); } });
    return () => { live = false; };
  }, [stored, current]);

  const persist = useCallback((update: FinanceUpdate): boolean => {
    if (!isVaulted(stored)) return setStored((value) => (isVaulted(value) ? value : update(value)));
    if (!session) return false;
    const active = session;
    const data = update(active.data);
    session = { ...active, data };
    publish();
    void sealFinance(data, active.vaultKey).then((sealed) => {
      if (session?.vaultKey !== active.vaultKey) return;
      session = { ...session, ct: sealed.vault.ct };
      setStored(sealed);
    });
    return true;
  }, [stored, setStored]);

  const unlock = useCallback(async (passphrase: string) => {
    if (!isVaulted(stored)) return;
    const opened = await openFinance(stored, passphrase);
    session = { vaultKey: opened.vaultKey, data: opened.data, ct: stored.vault.ct };
    publish();
  }, [stored]);

  const lock = useCallback(() => { session = null; publish(); }, []);

  const enableVault = useCallback(async (passphrase: string) => {
    if (isVaulted(stored)) return;
    const vaultKey = await deriveVaultKey(passphrase);
    const sealed = await sealFinance(stored, vaultKey);
    if (!setStored(sealed)) throw new Error('The finance record could not be saved. Try again when the workspace is online.');
    session = { vaultKey, data: stored, ct: sealed.vault.ct };
    publish();
  }, [stored, setStored]);

  const disableVault = useCallback((): boolean => {
    if (!isVaulted(stored) || !session) return false;
    const plain = session.data;
    if (!setStored(plain)) return false;
    session = null;
    publish();
    return true;
  }, [stored, setStored]);

  return useMemo<FinanceState>(() => {
    if (!vaulted) return { status: ready === false ? 'loading' : 'open', vaulted, data: stored as FinanceData, persist, unlock, lock, enableVault, disableVault };
    const unlocked = current && isVaulted(stored);
    return { status: unlocked ? 'open' : 'locked', vaulted, data: unlocked ? current.data : emptyFinance(), persist, unlock, lock, enableVault, disableVault };
  }, [vaulted, ready, stored, current, persist, unlock, lock, enableVault, disableVault]);
}
