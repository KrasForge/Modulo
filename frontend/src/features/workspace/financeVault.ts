import { parseFinance, type FinanceData } from './finance';

/**
 * Optional end-to-end encryption for the finance record. With a vault, the
 * server (and every backup) holds only AES-256-GCM ciphertext; the key is
 * derived from a passphrase with PBKDF2-SHA-256 on this device and kept in
 * memory for the session only. There is no recovery: a forgotten passphrase
 * means the encrypted data is gone.
 */

export interface FinanceVault { v: 1; kdf: 'PBKDF2-SHA-256'; iterations: number; salt: string; iv: string; ct: string; }
export interface VaultedFinance { version: 1; vault: FinanceVault; }
export type FinanceStored = FinanceData | VaultedFinance;

export const VAULT_ITERATIONS = 310_000;

const subtle = (): SubtleCrypto => {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new Error('Web Crypto is not available, so the finance vault cannot be used here.');
  return value;
};
const toBase64 = (bytes: Uint8Array): string => { let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary); };
const fromBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

export const isVaulted = (value: FinanceStored): value is VaultedFinance => 'vault' in value;

/** Parse the stored record: a vault stays opaque; anything else is finance data. */
export function parseFinanceStored(value: unknown): FinanceStored {
  const raw = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  const vault = typeof raw.vault === 'object' && raw.vault !== null ? raw.vault as Record<string, unknown> : undefined;
  if (vault && vault.v === 1 && typeof vault.salt === 'string' && typeof vault.iv === 'string' && typeof vault.ct === 'string' && Number.isInteger(vault.iterations)) {
    return { version: 1, vault: { v: 1, kdf: 'PBKDF2-SHA-256', iterations: vault.iterations as number, salt: vault.salt, iv: vault.iv, ct: vault.ct } };
  }
  return parseFinance(value);
}

export interface VaultKey { key: CryptoKey; salt: string; iterations: number; }

export async function deriveVaultKey(passphrase: string, salt?: string, iterations = VAULT_ITERATIONS): Promise<VaultKey> {
  const saltBytes = salt ? fromBase64(salt) : globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const material = await subtle().importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, salt: toBase64(saltBytes), iterations };
}

export async function sealFinance(data: FinanceData, vaultKey: VaultKey): Promise<VaultedFinance> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, vaultKey.key, new TextEncoder().encode(JSON.stringify(data))));
  return { version: 1, vault: { v: 1, kdf: 'PBKDF2-SHA-256', iterations: vaultKey.iterations, salt: vaultKey.salt, iv: toBase64(iv), ct: toBase64(ct) } };
}

/** Decrypt with a passphrase; throws on a wrong passphrase or tampered data. */
export async function openFinance(stored: VaultedFinance, passphrase: string): Promise<{ data: FinanceData; vaultKey: VaultKey }> {
  const vaultKey = await deriveVaultKey(passphrase, stored.vault.salt, stored.vault.iterations);
  return { data: await decryptWith(stored, vaultKey), vaultKey };
}

export async function decryptWith(stored: VaultedFinance, vaultKey: VaultKey): Promise<FinanceData> {
  try {
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(stored.vault.iv) }, vaultKey.key, fromBase64(stored.vault.ct));
    return parseFinance(JSON.parse(new TextDecoder().decode(plain)));
  } catch {
    throw new Error('Wrong passphrase, or the encrypted data is damaged.');
  }
}
