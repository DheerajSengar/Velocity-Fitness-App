export class CaptureError extends Error {
  constructor(
    readonly code:
      | 'AREA_TOO_LARGE'
      | 'INVALID_REQUEST'
      | 'IDEMPOTENCY_KEY_REUSED'
      | 'SESSION_BELONGS_TO_ANOTHER_USER'
      | 'CONCURRENT_MODIFICATION',
    message: string,
  ) {
    super(message);
    this.name = 'CaptureError';
  }
}

/**
 * Grid cells covered by a bounding box [minLng, minLat, maxLng, maxLat], as sorted string keys.
 *
 * Every capture writes one lock document per cell inside its transaction. Two captures whose loops share
 * any point share at least one cell, so they conflict on that document and MongoDB makes one retry
 * against the other's committed result. Captures in different cells never block each other.
 */
export function lockCellKeys(
  bbox: readonly [number, number, number, number],
  cellDegrees: number,
  maxCells: number,
): string[] {
  const [minX, minY, maxX, maxY] = bbox;
  const x0 = Math.floor(minX / cellDegrees);
  const x1 = Math.floor(maxX / cellDegrees);
  const y0 = Math.floor(minY / cellDegrees);
  const y1 = Math.floor(maxY / cellDegrees);
  const count = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (!Number.isFinite(count) || count > maxCells) {
    throw new CaptureError('AREA_TOO_LARGE', `Capture spans ${count} lock cells; the limit is ${maxCells}`);
  }
  const keys: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x}:${y}`);
  return keys.sort();
}
