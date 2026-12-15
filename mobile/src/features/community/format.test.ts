import { expect, it } from 'vitest';
import type { Post } from './api';
import { fmtArea, fmtDuration, shareText, timeAgo } from './format';

it('formats durations, ages and areas at their boundaries', () => {
  expect([0, 59.9, 3599, 3600].map(fmtDuration)).toEqual(['0:00', '0:59', '59:59', '1:00:00']);
  const now = Date.UTC(2026, 0, 10);
  expect([-5, 59, 60, 3600, 86_400].map((s) => timeAgo(now - s * 1000, now))).toEqual(['Just now', 'Just now', '1m ago', '1h ago', '1d ago']);
  expect(fmtArea(99_999)).toEqual({ value: '99,999', unit: 'M²' });
  expect(fmtArea(350_000)).toEqual({ value: '0.35', unit: 'KM²' });
});

it('writes a message for other apps that reads well with and without a claim or caption', () => {
  const post = { title: 'Morning Walk', caption: '', activity: 'walking', distanceM: 2500, durationS: 1800, gainedM2: 0, mine: true, user: { id: 'u', name: 'Asha', isDemo: false } } as Pick<Post, 'title' | 'caption' | 'activity' | 'distanceM' | 'durationS' | 'gainedM2' | 'mine' | 'user'>;
  expect(shareText(post, 'km')).toBe('Morning Walk\n2.50 km walk in 30:00\n\nShared from Velocity');
  expect(shareText({ ...post, mine: false, gainedM2: 12_345, caption: 'Lovely' }, 'km')).toBe('Morning Walk by Asha\n2.50 km walk in 30:00, claimed 12,345 m²\n\nLovely\n\nShared from Velocity');
});
