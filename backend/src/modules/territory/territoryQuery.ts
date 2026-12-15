import type { PolygonGeometry } from '@fitness/geo-engine';
import type { Db } from 'mongodb';
import { userOr, type PublicUser, type UserService } from '../users/userService.js';
import { COLLECTIONS } from './collections.js';

export interface TerritoryView {
  id: string;
  owner: PublicUser;
  mine: boolean;
  areaM2: number;
  geometry: PolygonGeometry;
}

interface TerritoryRow {
  _id: string;
  ownerId: string;
  status: string;
  areaM2: number;
  geometry: PolygonGeometry;
}

const MAX_TERRITORIES = 500;

/** Read side of the territory module: what is on the map right now, with owners' public names. */
export class TerritoryQuery {
  constructor(
    private readonly db: Db,
    private readonly users: UserService,
  ) {}

  /** Territories currently held by anyone that touch the box [west, south, east, north], largest first. */
  async inBox(viewerId: string, [w, s, e, n]: readonly [number, number, number, number]): Promise<TerritoryView[]> {
    const rows = await this.db
      .collection<TerritoryRow>(COLLECTIONS.territories)
      .find({
        status: 'active',
        geometry: { $geoIntersects: { $geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } } },
      })
      .sort({ areaM2: -1 })
      .limit(MAX_TERRITORIES)
      .toArray();
    const users = await this.users.publicUsers(rows.map((t) => t.ownerId));
    return rows.map((t) => ({ id: t._id, owner: userOr(users, t.ownerId), mine: t.ownerId === viewerId, areaM2: t.areaM2, geometry: t.geometry }));
  }
}
