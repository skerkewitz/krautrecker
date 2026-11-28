import { demoProject } from '../demoSong';
import type { Project } from '../types';
import { datasetteDreamsProject } from './datasetteDreams';
import { kernalPanicProject } from './kernalPanic';
import { spriteRunProject } from './spriteRun';

/**
 * The demo songs the app offers. The first one is the song the app opens without an autosave.
 * `id` names a demo on the command line: `npm run analyze -- demo:<id>`.
 */
export interface Demo {
  id: string;
  title: string;
  /** One line on what the song shows. */
  about: string;
  make: () => Project;
}

export const DEMOS: Demo[] = [
  { id: 'autobahn', title: 'Autobahn 16 bit', about: 'Motorik krautrock that tours the SNES features', make: demoProject },
  { id: 'kernal-panic', title: 'Kernal Panic', about: 'Fast C64-style action tune: chord arps, PWM lead, detuned saws', make: kernalPanicProject },
  { id: 'datasette-dreams', title: 'Datasette Dreams', about: 'Slow C64-style ballad: detuned saw chords, a breathing PWM lead', make: datasetteDreamsProject },
  { id: 'sprite-run', title: 'Sprite Run', about: 'Upbeat C64-style tune: a PWM bass, a detuned saw lead', make: spriteRunProject },
];

export function demoById(id: string): Demo | undefined {
  return DEMOS.find((d) => d.id === id);
}
