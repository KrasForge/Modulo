/**
 * The bottom bar of a phone: five of the six hubs, always at the same place. Work & Missions is the pill in the top bar
 * (WorkSheet.tsx); everything else, such as Settings, is in the drawer.
 *
 * Kept apart from the components so the rule can be unit-tested without a DOM
 * and so `PhoneChrome.tsx` stays a components-only module.
 */
import type { LucideIcon } from 'lucide-react';
import { HUBS } from '../plugins/modes';

export interface PhoneNavEntry {
  id: string;
  label: string;
  icon: LucideIcon;
}

/** The inbox is in the middle, below the button that captures something new. */
const ORDER = ['time-tasks', 'knowledge', 'inbox', 'media', 'life'];

export const PHONE_HUBS: readonly PhoneNavEntry[] = ORDER.map((id) => HUBS.find((hub) => hub.id === id)!);
