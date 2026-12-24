import { Capacitor } from '@capacitor/core';

/** Saves data as a file. On Android this opens the system's dialog, see androidDownloads.ts. */
export function saveFile(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const PAGE_STYLE = `
@media screen { [data-print-document] { display: none; } }
@media print {
  body > :not([data-print-document]) { display: none !important; }
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
}`;

/**
 * Prints an HTML document of its own from where it is asked for. A plugin runs in a frame that can open no window it
 * could write into, but it may print itself. The Android WebView cannot print, so the document is saved there.
 */
export async function printDocument(html: string): Promise<void> {
  const given = new DOMParser().parseFromString(html, 'text/html');
  const title = given.title.trim() || 'Document';
  if (Capacitor.getPlatform() === 'android') { saveFile(`${title}.html`, new Blob([html], { type: 'text/html' })); return; }
  given.querySelectorAll('script, iframe, object, embed, link, base').forEach((one) => one.remove());
  for (const one of given.querySelectorAll('*')) for (const { name } of [...one.attributes]) if (name.startsWith('on')) one.removeAttribute(name);

  const page = document.createElement('style');
  page.textContent = PAGE_STYLE;
  const host = document.createElement('div');
  host.dataset.printDocument = '';
  const inside = host.attachShadow({ mode: 'open' });
  for (const style of given.querySelectorAll('style')) {
    const own = document.createElement('style');
    // The document's root is the host here.
    own.textContent = (style.textContent ?? '').replace(/(^|[\s,{}])(?:html|body)(?=[\s,{.:>])/g, '$1:host');
    style.remove();
    inside.append(own);
  }
  inside.append(...document.importNode(given.body, true).childNodes);
  document.head.append(page);
  document.body.append(host);

  const before = document.title;
  const clear = () => { page.remove(); host.remove(); document.title = before; };
  await Promise.all([...inside.querySelectorAll('img')].map((image) => image.decode().catch(() => undefined)));
  document.title = title; // the name offered for a PDF
  window.addEventListener('afterprint', clear, { once: true });
  window.print();
}
