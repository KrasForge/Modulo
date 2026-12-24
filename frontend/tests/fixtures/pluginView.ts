import type { FrameLocator, Page } from '@playwright/test';

/** What the plugin of the open view shows. It is in a frame of its own (docs/architecture/decisions.md, 0014). */
export const pluginView = (page: Page): FrameLocator => page.frameLocator('[data-plugin-slot] iframe').first();

/** Errors of the page and its frames, without the one that `serviceWorkers: 'block'` itself causes in a frame without an origin. */
export function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => { if (!error.message.includes("Failed to read the 'serviceWorker' property")) errors.push(error.message); });
  return errors;
}

/** A panel beside a note. If another plugin brings it, it has a frame of its own inside the one of the notes. */
export const notePanel = (page: Page, id: string): FrameLocator => pluginView(page).frameLocator(`[data-plugin-slot="${id}"] iframe`);
