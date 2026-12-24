import type { OmnibarCommand, ViewContribution } from '../plugins/types';

export interface ViewCommand extends OmnibarCommand {
  view: string;
  viewLabel: string;
}

/** Commands of views that come with the application. Plugins bring theirs in `ViewContribution.commands`. */
const VIEW_COMMANDS: Record<string, readonly OmnibarCommand[]> = {
  'para-tasks': [{ verb: 'add task', shortcut: 'at', does: 'capture', as: 'Task' }, { verb: 'find task', shortcut: 'ft', does: 'find' }],
  'para-projects': [{ verb: 'find project', shortcut: 'fj', does: 'find', kinds: ['Project'] }],
  'wealth-cashflow': [{ verb: 'add expense', shortcut: 'ae', does: 'capture', as: 'Expense' }],
  'workout-planner': [{ verb: 'log set', shortcut: 'ls', does: 'capture', as: 'Workout set' }],
  'electronics-parts': [
    { verb: 'find part', shortcut: 'fp', does: 'find' },
    { verb: 'adjust stock', shortcut: 'as', does: 'capture', as: 'Stock change' },
  ],
  'home-inventory': [{ verb: 'find item', shortcut: 'fi', does: 'find' }],
  'journal-reflection': [{ verb: 'write journal', shortcut: 'wj', does: 'open' }],
  focus: [{ verb: 'start focus', shortcut: 'sf', does: 'open' }],
};

export const commandsOf = (views: readonly ViewContribution[]): ViewCommand[] =>
  views.flatMap((view) => (view.commands ?? VIEW_COMMANDS[view.id] ?? []).map((command) => ({ ...command, view: view.id, viewLabel: view.label })));

/** `> add expense 12.50 lunch`, `ae 12.50 lunch`. The verb has to be complete; `rest` is what follows it. */
export function readCommand(text: string, commands: readonly ViewCommand[]): { command: ViewCommand; rest: string } | null {
  const typed = text.replace(/^\s*>?\s*/, '');
  for (const command of commands) {
    for (const name of [command.verb, command.shortcut]) {
      if (!name || !typed.toLowerCase().startsWith(name)) continue;
      const rest = typed.slice(name.length);
      if (rest === '' || /^\s/.test(rest)) return { command, rest: rest.trim() };
    }
  }
  return null;
}

/** Commands whose verb begins with or contains what was typed so far. */
export function matchingCommands(text: string, commands: readonly ViewCommand[]): ViewCommand[] {
  const typed = text.replace(/^\s*>?\s*/, '').toLowerCase().trim();
  return typed ? commands.filter((command) => command.verb.includes(typed) || command.shortcut === typed) : [];
}

/** `/park pytest -q`: a command of the shell itself. It acts at once and is never a search. */
export interface SlashCommand {
  verb: string;
  hint: string;
  run: (rest: string) => void;
}

/** While the verb is typed, all that begin like it; after it, only the one that was meant. */
export function matchingSlash(text: string, commands: readonly SlashCommand[]): { command: SlashCommand; rest: string }[] {
  const [, verb, rest] = /^\s*(\/[^\s]*)(?:\s+([\s\S]*))?$/.exec(text) ?? [];
  if (!verb) return [];
  const exact = commands.find((command) => command.verb === verb.toLowerCase());
  if (exact) return [{ command: exact, rest: rest?.trim() ?? '' }];
  return rest === undefined ? commands.filter((command) => command.verb.startsWith(verb.toLowerCase())).map((command) => ({ command, rest: '' })) : [];
}

/** Where an address of another system is shown, or null. */
export function addressPath(text: string): string | null {
  const address = text.trim();
  if (/\s/.test(address)) return null;
  if (/^audit:\/\/[^/]/.test(address)) return `approvals?artifact=${encodeURIComponent(address)}`;
  if (spanOf(address)) return `dossiers?span=${encodeURIComponent(address)}`;
  return null;
}

/** `noesis://span/<publication>#<start>-<end>`: offsets are Unicode code points, as in Noesis. */
export function spanOf(address: string): { publication: string; start: number; end: number } | null {
  const [, publication, start, end] = /^noesis:\/\/span\/([^#\s]+)#(\d{1,9})-(\d{1,9})$/.exec(address) ?? [];
  if (!publication || Number(end) <= Number(start)) return null;
  try { return { publication: decodeURIComponent(publication), start: Number(start), end: Number(end) }; } catch { return null; }
}
export const spanAddress = (publication: string, start: number, end: number): string => `noesis://span/${encodeURIComponent(publication)}#${start}-${end}`;
