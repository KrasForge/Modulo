/** Events on `window` that tell other parts of the workspace that something changed. They pass between frames and the page. */
export const NOTICES: readonly string[] = [
  'modulo:links-changed', 'modulo:properties-changed', 'modulo:packs-changed', 'modulo:offline-notes',
  'modulo:audit-verified', 'modulo:reminders-published', 'modulo:open-journal',
];
