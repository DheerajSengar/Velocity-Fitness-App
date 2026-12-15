import { useMemo } from 'react';
import Mapbox from '@rnmapbox/maps';
import { smoothPolygons } from '@fitness/geo-engine';
import { initials, playerColor } from '../profile/profileLogic';
import type { Territory } from '../community/api';

/**
 * Everyone's territories: rounded outlines in the owner's colour with a badge naming them. Stays mounted even when
 * empty so that it keeps its place underneath the route, which is drawn later.
 */
export function TerritoryLayer({ territories }: { territories: readonly Territory[] }) {
  const shapes = useMemo(() => {
    const areas = [];
    const badges = [];
    for (const t of territories) {
      const color = playerColor(t.owner.name, t.mine);
      const polygons = smoothPolygons(t.geometry);
      areas.push({ type: 'Feature' as const, id: t.id, properties: { color, mine: t.mine }, geometry: { type: 'MultiPolygon' as const, coordinates: polygons } });
      badges.push({
        type: 'Feature' as const,
        id: t.id,
        properties: { color, initials: initials(t.owner.name), label: `${t.mine ? 'You' : t.owner.name}${t.owner.isDemo ? ' · DEMO' : ''}`, rank: -t.areaM2 },
        geometry: { type: 'Point' as const, coordinates: badgePosition(polygons) },
      });
    }
    return {
      areas: { type: 'FeatureCollection' as const, features: areas },
      badges: { type: 'FeatureCollection' as const, features: badges },
    };
  }, [territories]);

  return (
    <>
      <Mapbox.ShapeSource id="world-territories" shape={shapes.areas}>
        <Mapbox.FillLayer id="world-territories-fill" style={{ fillColor: ['get', 'color'], fillOpacity: ['case', ['get', 'mine'], 0.42, 0.32] }} />
        <Mapbox.LineLayer id="world-territories-edge" style={{ lineColor: ['get', 'color'], lineWidth: 2, lineJoin: 'round' }} />
      </Mapbox.ShapeSource>
      <Mapbox.ShapeSource id="world-badges" shape={shapes.badges}>
        <Mapbox.CircleLayer id="world-badges-dot" minZoomLevel={12} style={{ circleRadius: 15, circleColor: ['get', 'color'], circleStrokeColor: '#FFFFFF', circleStrokeWidth: 2 }} />
        <Mapbox.SymbolLayer
          id="world-badges-initials"
          minZoomLevel={12}
          style={{ textField: ['get', 'initials'], textSize: 12, textColor: '#FFFFFF', textAllowOverlap: true, textIgnorePlacement: true }}
        />
        <Mapbox.SymbolLayer
          id="world-badges-label"
          minZoomLevel={13.5}
          style={{ textField: ['get', 'label'], textSize: 12, textColor: '#FFFFFF', textHaloColor: '#04070F', textHaloWidth: 1.4, textAnchor: 'top', textOffset: [0, 1.7], symbolSortKey: ['get', 'rank'] }}
        />
      </Mapbox.ShapeSource>
    </>
  );
}

/** Area centroid of the biggest part, which sits inside all but strongly curved shapes. */
function badgePosition(polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly [number, number]>>>): [number, number] {
  let best: [number, number] = [0, 0];
  let bestArea = -1;
  for (const [ring] of polygons) {
    if (!ring || ring.length === 0) continue;
    const [ox, oy] = ring[0]!;
    let a = 0;
    let x = 0;
    let y = 0;
    for (let i = 1; i < ring.length; i++) {
      const x0 = ring[i - 1]![0] - ox;
      const y0 = ring[i - 1]![1] - oy;
      const x1 = ring[i]![0] - ox;
      const y1 = ring[i]![1] - oy;
      const cross = x0 * y1 - x1 * y0;
      a += cross;
      x += (x0 + x1) * cross;
      y += (y0 + y1) * cross;
    }
    if (Math.abs(a) > bestArea) {
      bestArea = Math.abs(a);
      best = a === 0 ? [ox, oy] : [ox + x / (3 * a), oy + y / (3 * a)];
    }
  }
  return best;
}
