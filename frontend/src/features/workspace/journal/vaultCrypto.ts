import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { argon2idAsync } from '@noble/hashes/argon2';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';

/**
 * The journal is encrypted with a random key that only the client knows. The server keeps that key twice, each
 * time wrapped: with the passphrase (Argon2id) and with the recovery key. A new passphrase wraps the same key
 * anew, so no entry is encrypted again. Plain JavaScript, because WebCrypto has no Argon2 and is missing on
 * pages without https.
 */
export interface VaultKey {
  format: 'modulo.journal-key-v1';
  passphrase: { kdf: 'argon2id'; m: number; t: number; p: number; salt: string; box: string };
  recovery: { box: string };
}

/** RFC 9106, section 4: the recommendation for devices with little memory (64 MiB). */
const COST = { m: 65_536, t: 3, p: 4 };
export const SHORTEST_PASSPHRASE = 12;
/** Lengths of entries are rounded up, so that their size says less. */
const BLOCK = 256;

const utf8 = new TextEncoder();
const random = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes));
const encode = (bytes: Uint8Array) => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text); };
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function seal(key: Uint8Array, plain: Uint8Array, about: string): string {
  const nonce = random(24), sealed = xchacha20poly1305(key, nonce, utf8.encode(about)).encrypt(plain);
  const box = new Uint8Array(24 + sealed.length);
  box.set(nonce);
  box.set(sealed, 24);
  return encode(box);
}
/** Throws if the key is another one, or if the box belongs to something else or was changed. */
function open(key: Uint8Array, box: string, about: string): Uint8Array {
  const bytes = decode(box);
  return xchacha20poly1305(key, bytes.subarray(0, 24), utf8.encode(about)).decrypt(bytes.subarray(24));
}

const BY_PASSPHRASE = 'modulo.journal-key-v1 passphrase', BY_RECOVERY = 'modulo.journal-key-v1 recovery';
const stretched = (passphrase: string, salt: Uint8Array, { m, t, p }: typeof COST) =>
  argon2idAsync(utf8.encode(passphrase.normalize('NFKC')), salt, { m, t, p, dkLen: 32, asyncTick: 25 });

async function wrapped(key: Uint8Array, passphrase: string): Promise<VaultKey['passphrase']> {
  if ([...passphrase].length < SHORTEST_PASSPHRASE) throw new Error(`The passphrase needs at least ${SHORTEST_PASSPHRASE} characters.`);
  const salt = random(16);
  return { kdf: 'argon2id', ...COST, salt: encode(salt), box: seal(await stretched(passphrase, salt, COST), key, BY_PASSPHRASE) };
}

// Crockford's alphabet: no I, L, O and U, so that a printed key can be typed without doubt.
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const check = (secret: Uint8Array) => sha256(secret).subarray(0, 3);
function spell(secret: Uint8Array): string {
  const all = [...secret, ...check(secret)]; // 35 bytes are exactly 56 letters
  let bits = '';
  for (const byte of all) bits += byte.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g)!.map((five) => LETTERS[parseInt(five, 2)]).join('').match(/.{4}/g)!.join('-');
}
function unspell(text: string): Uint8Array {
  const letters = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const bits = [...letters].map((letter) => { const at = LETTERS.indexOf(letter); return at < 0 ? 'x' : at.toString(2).padStart(5, '0'); }).join('');
  if (bits.length !== 280 || bits.includes('x')) throw new Error('This is no complete recovery key: it has 14 groups of 4 characters.');
  const all = Uint8Array.from(bits.match(/.{8}/g)!, (byte) => parseInt(byte, 2)), secret = all.subarray(0, 32);
  if (!check(secret).every((byte, n) => byte === all[32 + n])) throw new Error('The recovery key has a typing mistake.');
  return secret;
}
const recoveryKey = (secret: Uint8Array) => hkdf(sha256, secret, undefined, BY_RECOVERY, 32);

export async function newVault(passphrase: string): Promise<{ key: Uint8Array; stored: VaultKey; recovery: string }> {
  const key = random(32), secret = random(32);
  return { key, recovery: spell(secret),
    stored: { format: 'modulo.journal-key-v1', passphrase: await wrapped(key, passphrase), recovery: { box: seal(recoveryKey(secret), key, BY_RECOVERY) } } };
}

export function readVaultKey(value: unknown): VaultKey {
  const { format, passphrase, recovery } = (value ?? {}) as Partial<VaultKey>;
  const whole = (n: unknown, least: number, most: number) => Number.isInteger(n) && (n as number) >= least && (n as number) <= most;
  // The limits keep a damaged record from using up the memory of the device.
  if (format !== 'modulo.journal-key-v1' || passphrase?.kdf !== 'argon2id' || typeof passphrase.salt !== 'string' || typeof passphrase.box !== 'string'
    || typeof recovery?.box !== 'string' || !whole(passphrase.m, 8 * 4, 1_048_576) || !whole(passphrase.t, 1, 16) || !whole(passphrase.p, 1, 16)) {
    throw new Error('The key of the journal was made by a newer version of Modulo, or it is damaged.');
  }
  return value as VaultKey;
}

export async function openWithPassphrase(stored: VaultKey, passphrase: string): Promise<Uint8Array> {
  const key = await stretched(passphrase, decode(stored.passphrase.salt), stored.passphrase);
  try { return open(key, stored.passphrase.box, BY_PASSPHRASE); } catch { throw new Error('This passphrase does not open the journal.'); }
}
export function openWithRecovery(stored: VaultKey, text: string): Uint8Array {
  const key = recoveryKey(unspell(text));
  try { return open(key, stored.recovery.box, BY_RECOVERY); } catch { throw new Error('This recovery key belongs to another journal, or to an earlier recovery key.'); }
}
/** The key stays the same, and so does everything that is encrypted with it. */
export const withPassphrase = async (stored: VaultKey, key: Uint8Array, passphrase: string): Promise<VaultKey> => ({ ...stored, passphrase: await wrapped(key, passphrase) });
export function withNewRecovery(stored: VaultKey, key: Uint8Array): { stored: VaultKey; recovery: string } {
  const secret = random(32);
  return { recovery: spell(secret), stored: { ...stored, recovery: { box: seal(recoveryKey(secret), key, BY_RECOVERY) } } };
}

const about = (id: string) => `modulo.journal-entry-v1 ${id}`;
/** A short name made of the content. */
export const nameOf = (box: string): string => [...sha256(utf8.encode(box)).subarray(0, 6)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
/** Bound to its name: the server cannot show one entry as another. */
export function sealEntry(key: Uint8Array, id: string, value: unknown): string {
  const plain = utf8.encode(JSON.stringify(value)), padded = new Uint8Array(Math.ceil(plain.length / BLOCK) * BLOCK).fill(32);
  padded.set(plain);
  return seal(key, padded, about(id));
}
export const openEntry = (key: Uint8Array, id: string, box: string): unknown => JSON.parse(new TextDecoder().decode(open(key, box, about(id))));
