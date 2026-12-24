import { newElectronicsId, type ElectronicsData, type ElectronicsPart } from '../electronicsWorkbench';

export interface PartCode { mpn: string; quantity?: number }

const count = (value: string | undefined) => (value && /^\d{1,7}$/.test(value) && Number(value) > 0 ? Number(value) : undefined);

/**
 * What a label on a bag of parts says. Mouser and DigiKey print the fields of ISO 15434 (`1P` part number, `Q`
 * quantity), LCSC prints `{pm:…,qty:…}`. Anything else is taken as the part number itself.
 */
export function readPartCode(code: string): PartCode {
  const text = code.trim();
  if (text.startsWith('[)>')) {
    // eslint-disable-next-line no-control-regex
    const fields = text.split(/[\x1d\x1e\x04]/);
    const mpn = fields.find((field) => field.startsWith('1P'))?.slice(2).trim();
    if (mpn) return { mpn, quantity: count(fields.find((field) => /^Q\d+$/.test(field))?.slice(1)) };
  }
  if (/^\{.*\}$/.test(text)) {
    const fields = new Map(text.slice(1, -1).split(',').map((pair) => [pair.slice(0, pair.indexOf(':')).trim(), pair.slice(pair.indexOf(':') + 1).trim()]));
    const mpn = fields.get('pm');
    if (mpn) return { mpn, quantity: count(fields.get('qty')) };
  }
  return { mpn: text };
}

export function findPart(data: ElectronicsData, code: string): ElectronicsPart | undefined {
  const mpn = readPartCode(code).mpn.toLowerCase();
  return data.parts.find((part) => part.manufacturerPart?.toLowerCase() === mpn || part.name.toLowerCase() === mpn);
}

/** Adds to the stock of a known part, or creates the part. */
export function stockPart(data: ElectronicsData, code: string, quantity: number): ElectronicsData {
  const known = findPart(data, code);
  if (known) return { ...data, parts: data.parts.map((part) => (part.id === known.id ? { ...part, quantity: part.quantity + quantity } : part)) };
  const { mpn } = readPartCode(code);
  return { ...data, parts: [{ id: newElectronicsId('part'), name: mpn, category: 'Other', manufacturerPart: mpn, quantity, reorderAt: 0, location: '', notes: '' }, ...data.parts] };
}

/** Takes back `stockPart`. A part that it created goes, unless something else has been counted in since. */
export function unstockPart(data: ElectronicsData, code: string, quantity: number, created: boolean): ElectronicsData {
  const known = findPart(data, code);
  if (!known) return data;
  if (created && known.quantity === quantity) return { ...data, parts: data.parts.filter((part) => part.id !== known.id) };
  return { ...data, parts: data.parts.map((part) => (part.id === known.id ? { ...part, quantity: Math.max(0, part.quantity - quantity) } : part)) };
}
