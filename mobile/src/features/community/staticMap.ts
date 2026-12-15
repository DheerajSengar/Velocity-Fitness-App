export interface StaticMapInput {
  readonly line: ReadonlyArray<readonly [number, number]>;
  readonly rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  /** #RRGGBB */
  readonly color: string;
  /** Size in points; the image is requested at 2x. */
  readonly width: number;
  readonly height: number;
  readonly token: string;
}

/** Mapbox rejects URLs over 8,192 characters, and more detail than this is invisible at card size. */
const MAX_VERTICES = 300;

/** A dark map picture framing a route and its loops, for lists where a live map per row would be far too heavy. */
export function staticMapUrl(m: StaticMapInput): string | null {
  const color = m.color.replace('#', '');
  const shapes = m.rings.length + (m.line.length >= 2 ? 1 : 0);
  if (shapes === 0 || !m.token) return null;
  const budget = Math.max(8, Math.floor(MAX_VERTICES / shapes));
  const encode = (pts: ReadonlyArray<readonly [number, number]>) => encodeURIComponent(encodePolyline(thin(pts, budget)));
  const overlays = [
    ...m.rings.map((r) => `path-3+${color}-1+${color}-0.35(${encode(r)})`),
    ...(m.line.length >= 2 ? [`path-5+${color}-1(${encode(m.line)})`] : []),
  ];
  const size = `${Math.min(1280, Math.round(m.width))}x${Math.min(1280, Math.round(m.height))}@2x`;
  return `https://api.mapbox.com/styles/v1/mapbox/dark-v11/static/${overlays.join(',')}/auto/${size}?padding=36&access_token=${encodeURIComponent(m.token)}`;
}

/** Evenly drops vertices down to `max`, always keeping both ends. */
export function thin<T>(pts: readonly T[], max: number): T[] {
  if (pts.length <= max) return pts.slice();
  return Array.from({ length: max }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (max - 1))]!);
}

/** Google encoded polyline, precision 5, from [lng, lat] pairs. */
export function encodePolyline(pts: ReadonlyArray<readonly [number, number]>): string {
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  const push = (delta: number) => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lngDeg, latDeg] of pts) {
    const lat = Math.round(latDeg * 1e5);
    const lng = Math.round(lngDeg * 1e5);
    push(lat - prevLat);
    push(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return out;
}
