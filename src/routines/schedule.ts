// When a routine is due. Times are local ones, since people think in them.
import { now } from '../lib/files.ts';

export type Every = 'hourly' | 'daily' | 'weekly' | 'monthly';
/** weekday: 0 is Sunday; null for hourly and daily, and for a monthly one on the first of the month. */
export interface Schedule { every: Every; weekday: number | null; hour: number }

/** The time that routines go by. Tests set it. */
export const clock = (): number => Number(process.env['FACTORY_ROUTINES_NOW']) || now();

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const EVERY: readonly Every[] = ['hourly', 'daily', 'weekly', 'monthly'];
const MORNING = 6;

/** hourly | daily [HOUR] | weekly [WEEKDAY] [HOUR] | monthly [WEEKDAY] [HOUR], such as "weekly monday
 *  7:00": at 6 and on Monday unless it says more. Monthly is the first of the month, or the first such
 *  weekday in it. Null when it is none of these. */
export function parseSchedule(text: string): Schedule | null {
  const [first = '', ...rest] = text.toLowerCase().split(/\s+/).filter(Boolean);
  const every = EVERY.find((e) => e === first);
  if (!every) return null;
  const dated = every === 'weekly' || every === 'monthly';
  let weekday = every === 'weekly' ? 1 : null;
  let hour = every === 'hourly' ? 0 : MORNING;
  if (dated && rest[0] !== undefined && /^[a-z]/.test(rest[0])) {
    const name = rest.shift()!;
    const found = name.length < 3 ? -1 : DAYS.findIndex((d) => d.startsWith(name));
    if (found < 0) return null;
    weekday = found;
  }
  if (every !== 'hourly' && rest[0] !== undefined) {
    const at = /^([01]?[0-9]|2[0-3])(?::00)?$/.exec(rest.shift()!);
    if (!at) return null;
    hour = Number(at[1]);
  }
  return rest.length ? null : { every, weekday, hour };
}

const epoch = (d: Date): number => Math.floor(d.getTime() / 1000);
/** The time in the period that is STEP periods after the one of AT. */
function timeIn({ every, weekday, hour }: Schedule, at: number, step: number): number {
  const d = new Date(at * 1000);
  const [year, month, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
  if (every === 'hourly') return at - (at % 3600) + step * 3600;
  if (every === 'daily') return epoch(new Date(year, month, day + step, hour));
  if (every === 'weekly') return epoch(new Date(year, month, day - d.getDay() + (weekday ?? 1) + 7 * step, hour));
  const first = new Date(year, month + step, 1, hour);
  return weekday === null ? epoch(first)
    : epoch(new Date(first.getFullYear(), first.getMonth(), 1 + ((weekday - first.getDay() + 7) % 7), hour));
}
/** The latest scheduled time that is not after AT. */
export const lastTime = (s: Schedule, at: number): number => [0, -1].map((step) => timeIn(s, at, step)).find((t) => t <= at)!;
/** The first scheduled time after AT. */
export const nextTime = (s: Schedule, at: number): number => [0, 1].map((step) => timeIn(s, at, step)).find((t) => t > at)!;
