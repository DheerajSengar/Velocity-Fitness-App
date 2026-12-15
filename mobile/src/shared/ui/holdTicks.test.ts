import { expect, it } from 'vitest';
import { holdTickStrength } from './holdTicks';

it('only ever gets stronger as the button fills', () => {
  const rank = { light: 0, medium: 1, heavy: 2 };
  const felt = Array.from({ length: 11 }, (_, i) => rank[holdTickStrength(i / 10)]);
  expect(felt).toEqual([...felt].sort());
  expect(new Set(felt).size).toBe(3);
});
