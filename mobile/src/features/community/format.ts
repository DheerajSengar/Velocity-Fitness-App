import { distanceUnit, distanceValue, type Units } from '../profile/profileLogic';
import type { ActivityType } from '../tracking/types';
import type { Post } from './api';

export const ACTIVITY_NOUN: Record<ActivityType, string> = { walking: 'Walk', running: 'Run', cycling: 'Ride' };

export function dayPart(ts: number): string {
  const h = new Date(ts).getHours();
  return h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
}

export function fmtDuration(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function timeAgo(ts: number, now: number): string {
  const s = Math.max(0, (now - ts) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** 12,345 m² below a tenth of a square kilometre, 0.35 km² above. */
export function fmtArea(m2: number): { value: string; unit: string } {
  return m2 >= 100_000 ? { value: (m2 / 1e6).toFixed(2), unit: 'KM²' } : { value: Math.round(m2).toLocaleString('en-US'), unit: 'M²' };
}

/** What is sent when a post is passed on to WhatsApp, messages and so on. */
export function shareText(post: Pick<Post, 'title' | 'caption' | 'activity' | 'distanceM' | 'durationS' | 'gainedM2' | 'mine' | 'user'>, units: Units): string {
  const area = fmtArea(post.gainedM2);
  const facts = [
    `${distanceValue(post.distanceM, units)} ${distanceUnit(units).toLowerCase()} ${ACTIVITY_NOUN[post.activity].toLowerCase()} in ${fmtDuration(post.durationS)}`,
    ...(post.gainedM2 > 0 ? [`claimed ${area.value} ${area.unit.toLowerCase()}`] : []),
  ].join(', ');
  return [`${post.title}${post.mine ? '' : ` by ${post.user.name}`}`, facts, ...(post.caption ? ['', post.caption] : []), '', 'Shared from Velocity'].join('\n');
}
