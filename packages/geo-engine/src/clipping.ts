import * as clippingTypes from 'polygon-clipping';
import clippingModule from 'polygon-clipping';

/**
 * polygon-clipping ships CommonJS plus an ESM build whose only export is `default`, while its type
 * declarations list named exports. The default export carries the real functions in every runtime
 * (Node, Vitest, Metro), so use it and keep the declared types.
 */
export const clipping = clippingModule as unknown as typeof clippingTypes;
export type { MultiPolygon as ClipMulti, Polygon as ClipPolygon, Ring as ClipRing, Pair as ClipPair } from 'polygon-clipping';
