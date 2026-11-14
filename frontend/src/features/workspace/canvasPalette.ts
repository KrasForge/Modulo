/**
 * Resolves design tokens (HSL channel CSS variables on <html>) into canvas paint strings,
 * cached per token/alpha until `invalidate()` (theme change). Shared by the canvas graphs.
 */
export function createTokenPalette() {
  let cache = new Map<string, string>();
  let font: string | null = null;
  return {
    color(token: string, alpha?: number): string {
      const key = alpha == null ? token : `${token}/${alpha}`;
      let v = cache.get(key);
      if (!v) {
        const channels = getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '0 0% 50%';
        v = alpha == null ? `hsl(${channels})` : `hsl(${channels} / ${alpha})`;
        cache.set(key, v);
      }
      return v;
    },
    /** A colour already in CSS form (a token reference or a literal) resolved for canvas. */
    resolve(value: string, alpha?: number): string {
      const match = /^hsl\(var\((--[a-z0-9-]+)(?:,\s*var\((--[a-z0-9-]+)\))?\)\)$/i.exec(value.trim());
      if (!match) return value;
      const channels = getComputedStyle(document.documentElement).getPropertyValue(match[1]).trim()
        || (match[2] ? getComputedStyle(document.documentElement).getPropertyValue(match[2]).trim() : '')
        || '0 0% 50%';
      return alpha == null ? `hsl(${channels})` : `hsl(${channels} / ${alpha})`;
    },
    fontFamily(): string {
      if (!font) font = getComputedStyle(document.body).fontFamily || 'sans-serif';
      return font;
    },
    invalidate() {
      cache = new Map();
      font = null;
    },
  };
}
export const clampZoom = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
