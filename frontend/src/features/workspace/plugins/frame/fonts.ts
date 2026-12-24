/** The fonts that Modulo's page has loaded. A frame has no network, so it gets them from there. */
export interface FontFile { family: string; weight: string; style: string; unicodeRange: string; data: ArrayBuffer }

let files: Promise<FontFile[]> | undefined;
export const loadedFonts = (): Promise<FontFile[]> => (files ??= read().catch(() => { files = undefined; return []; }));

async function read(): Promise<FontFile[]> {
  await document.fonts.ready;
  const loaded = [...document.fonts].filter((font) => font.status === 'loaded');
  const sheets = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="https://"]')].map((link) => link.href);
  const found: FontFile[] = [];
  for (const href of new Set(sheets)) {
    const css = await (await fetch(href, { credentials: 'omit' })).text();
    for (const [, block] of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
      const value = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1].trim().replace(/^['"]|['"]$/g, '') ?? '';
      const face = { family: value('font-family'), weight: value('font-weight'), style: value('font-style') || 'normal', unicodeRange: value('unicode-range') };
      const url = /url\(["']?(https:[^"')]+)/.exec(block)?.[1];
      // Only the parts that the page needed: a font comes in dozens of files, one for each script.
      const wanted = loaded.some((font) => font.family.replace(/["']/g, '') === face.family && font.weight === face.weight && font.unicodeRange.split(',')[0].trim().toLowerCase() === face.unicodeRange.split(',')[0].trim().toLowerCase());
      if (url && wanted) found.push({ ...face, data: await (await fetch(url, { credentials: 'omit' })).arrayBuffer() });
    }
  }
  return found;
}
