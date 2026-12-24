import { createContext } from 'react';
import type { Surface } from './broker';

/** How a part of the page gets a frame for a plugin: directly from the broker, or inside a frame through its port. */
export interface FrameAccessApi {
  sessionKey: string;
  /** May it use the microphone? The frame has to say so before it loads. */
  records: (plugin: string) => boolean;
  admit: (surface: Surface) => Promise<string>;
  withdraw: (ticket: string) => void;
}
export const FrameAccess = createContext<FrameAccessApi | null>(null);
