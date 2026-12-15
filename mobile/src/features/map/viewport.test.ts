import { expect, it } from 'vitest';
import type { Bounds } from '../community/api';
import { MAX_VIEW_DEGREES, boundsToLoad } from './viewport';

const view: Bounds = [77.2, 28.6, 77.22, 28.64];

it('loads a margin around the view and nothing more until the view leaves it', () => {
  const loaded = boundsToLoad(view, null)!;
  expect(boundsToLoad(view, loaded)).toBeNull();
  expect(boundsToLoad([77.205, 28.61, 77.225, 28.65], loaded)).toBeNull();
  expect(boundsToLoad([77.23, 28.6, 77.25, 28.64], loaded)).not.toBeNull();
});

it('never asks for more than the server allows', () => {
  const b = boundsToLoad([77, 28, 77.95, 28.95], null)!;
  expect(Math.max(b[2] - b[0], b[3] - b[1])).toBeLessThanOrEqual(MAX_VIEW_DEGREES);
  expect(boundsToLoad([0, 0, 2, 2], null)).toBeNull();
  expect(boundsToLoad([1, 1, 1, 1], null)).toBeNull();
});
