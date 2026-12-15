import { type ActivityType, type GpsPoint } from '@fitness/geo-engine';
import { mulberry32 } from '@fitness/geo-engine/testing/traces';
import type { Db } from 'mongodb';
import { SOCIAL_COLLECTIONS } from '../shared/db/socialCollections.js';
import type { SocialService } from '../modules/social/socialService.js';
import { COLLECTIONS } from '../modules/territory/collections.js';

/**
 * SYNTHETIC SAMPLE DATA for development: invented players with invented activities, flagged `isDemo` so the app
 * labels them. They go through the same share and capture code as real uploads, so the feed and the map are
 * consistent with each other.
 *
 * Street geometry (central Delhi): (c) OpenStreetMap contributors, ODbL.
 */
type Path = ReadonlyArray<readonly [number, number]>;

const DEMO_SESSION_PREFIX = 'demo-seed-';
/** The shapes are drawn around this point and can be moved elsewhere with `near`. */
const SEED_ORIGIN = { lng: 77.2187, lat: 28.6195 };

const CONNAUGHT_INNER: Path = [[77.21977,28.63393],[77.2199,28.63391],[77.22003,28.63388],[77.22016,28.63385],[77.22028,28.6338],[77.22039,28.63374],[77.22052,28.63366],[77.22063,28.63357],[77.22076,28.63343],[77.22089,28.6332],[77.22095,28.63303],[77.22098,28.63283],[77.22096,28.63263],[77.22088,28.63236],[77.22076,28.63217],[77.22065,28.63203],[77.22052,28.63192],[77.22037,28.63182],[77.22016,28.63173],[77.21998,28.63167],[77.21982,28.63165],[77.21958,28.63164],[77.21939,28.63168],[77.2192,28.63175],[77.21897,28.63187],[77.21885,28.63196],[77.21868,28.63211],[77.21857,28.63226],[77.21846,28.6325],[77.21841,28.63279],[77.21842,28.63295],[77.2185,28.6332],[77.21862,28.6334],[77.21878,28.63359],[77.21899,28.63375],[77.21925,28.63387],[77.2195,28.63393],[77.21977,28.63393]];
const INDIA_GATE: Path = [[77.2278,28.61488],[77.22813,28.61492],[77.22838,28.61498],[77.2291,28.6153],[77.22966,28.61556],[77.23078,28.61606],[77.2311,28.61616],[77.23126,28.61618],[77.23151,28.61617],[77.23177,28.6161],[77.23201,28.61595],[77.23263,28.61555],[77.23336,28.61515],[77.23407,28.61478],[77.23425,28.61462],[77.23441,28.61446],[77.23456,28.61425],[77.23466,28.61401],[77.23456,28.6128],[77.2345,28.6115],[77.23449,28.61137],[77.23438,28.61106],[77.23427,28.61091],[77.23406,28.6107],[77.23386,28.61061],[77.23295,28.61023],[77.23242,28.60997],[77.23138,28.60954],[77.2311,28.6095],[77.23071,28.60952],[77.23039,28.60958],[77.22965,28.61002],[77.22886,28.61048],[77.22816,28.61092],[77.22787,28.6112],[77.22772,28.61143],[77.2276,28.61168],[77.22766,28.61282],[77.22776,28.61406],[77.2278,28.61488]];
const LODHI: Path = [[77.22351,28.59283],[77.22372,28.5931],[77.22521,28.59326],[77.22635,28.59338],[77.22723,28.59347],[77.22842,28.5936],[77.22882,28.59364],[77.22885,28.59275],[77.22889,28.59166],[77.22899,28.59112],[77.22844,28.59104],[77.22639,28.59079],[77.2259,28.59062],[77.22597,28.59023],[77.2261,28.58949],[77.22614,28.58898],[77.2262,28.5884],[77.22542,28.5883],[77.2248,28.58824],[77.22396,28.58814],[77.22383,28.58904],[77.22376,28.58962],[77.22369,28.5903],[77.22361,28.5906],[77.22359,28.59135],[77.22354,28.5922],[77.22351,28.59283]];
const MANDI_HOUSE: Path = [[77.23712,28.62079],[77.23742,28.62065],[77.23811,28.62044],[77.23916,28.62016],[77.2399,28.61995],[77.24028,28.61994],[77.24035,28.62103],[77.24039,28.62195],[77.2405,28.62288],[77.24066,28.6236],[77.24079,28.62422],[77.24064,28.62466],[77.24032,28.62502],[77.24011,28.62475],[77.23898,28.62323],[77.23774,28.62165],[77.23712,28.62079]];
const RAJPATH_BLOCK: Path = [[77.21895,28.6193],[77.21891,28.61902],[77.21883,28.6183],[77.21875,28.6171],[77.21874,28.6169],[77.21792,28.61671],[77.21673,28.61677],[77.21546,28.61684],[77.21431,28.61689],[77.21274,28.61698],[77.21236,28.61787],[77.2124,28.61853],[77.21246,28.61928],[77.21251,28.62011],[77.21253,28.62071],[77.2126,28.62123],[77.21236,28.6216],[77.21183,28.62225],[77.21235,28.623],[77.21249,28.62376],[77.21291,28.6238],[77.21316,28.62326],[77.21383,28.62282],[77.21461,28.62236],[77.21541,28.62192],[77.21605,28.62183],[77.21626,28.62142],[77.21694,28.62102],[77.21761,28.62064],[77.21821,28.62034],[77.21864,28.62039],[77.2187,28.61975],[77.21895,28.6193]];
const JANPATH: Path = [[77.21924,28.62622],[77.21917,28.62517],[77.21911,28.62428],[77.21904,28.62313],[77.21897,28.62214],[77.21892,28.62127],[77.21888,28.62072]];

interface SeedActivity {
  readonly key: string;
  readonly user: string;
  readonly activity: ActivityType;
  readonly path: Path;
  readonly speed: number;
  readonly daysAgo: number;
  readonly hour: number;
  readonly title: string;
  readonly caption: string;
  readonly kudos: readonly string[];
  readonly comments: ReadonlyArray<readonly [user: string, text: string]>;
}

/** Oldest first: later activities may take land from earlier ones. */
const ACTIVITIES: readonly SeedActivity[] = [
  { key: 'inner-1', user: 'Aarav Mehta', activity: 'walking', path: CONNAUGHT_INNER, speed: 1.4, daysAgo: 6, hour: 18, title: 'Inner Circle after work', caption: 'One lap of CP and the whole circle is mine. Who wants it?', kudos: ['Meera Iyer', 'Kabir Singh'], comments: [['Zoya Khan', 'Not for long.']] },
  { key: 'lodhi-1', user: 'Meera Iyer', activity: 'running', path: LODHI, speed: 2.9, daysAgo: 4, hour: 6, title: 'Lodhi loop before sunrise', caption: 'Cool air, empty paths and peacocks everywhere. Best start to the week.', kudos: ['Aarav Mehta', 'Zoya Khan', 'Rohan Das'], comments: [['Rohan Das', 'What time do you start? I will join on Thursday.'], ['Meera Iyer', '5:45 at the main gate!']] },
  { key: 'janpath-1', user: 'Rohan Das', activity: 'walking', path: JANPATH, speed: 1.3, daysAgo: 3, hour: 20, title: 'Janpath evening stroll', caption: 'No loop today, just an easy walk with chai at the end.', kudos: ['Meera Iyer'], comments: [] },
  { key: 'gate-1', user: 'Kabir Singh', activity: 'running', path: INDIA_GATE, speed: 3.1, daysAgo: 2, hour: 6, title: 'India Gate hexagon', caption: 'Full hexagon without stopping. First 2K+ of the month and a big claim.', kudos: ['Aarav Mehta', 'Meera Iyer', 'Zoya Khan', 'Rohan Das'], comments: [['Aarav Mehta', 'Huge area! Respect.']] },
  { key: 'mandi-1', user: 'Rohan Das', activity: 'walking', path: MANDI_HOUSE, speed: 1.5, daysAgo: 1, hour: 7, title: 'Mandi House triangle', caption: 'My first territory. Small but it counts.', kudos: ['Kabir Singh', 'Meera Iyer'], comments: [['Kabir Singh', 'Welcome to the map!']] },
  { key: 'block-1', user: 'Meera Iyer', activity: 'running', path: RAJPATH_BLOCK, speed: 2.7, daysAgo: 1, hour: 18, title: 'Janpath to Windsor Place', caption: 'Testing a longer evening route. Legs say no, map says yes.', kudos: ['Zoya Khan'], comments: [] },
  { key: 'inner-2', user: 'Zoya Khan', activity: 'running', path: CONNAUGHT_INNER, speed: 3, daysAgo: 0, hour: 6, title: 'Taking back the Circle', caption: 'Told you, Aarav. CP belongs to the early birds.', kudos: ['Meera Iyer', 'Kabir Singh', 'Rohan Das'], comments: [['Aarav Mehta', 'See you tonight for the rematch.']] },
];

const M_PER_DEG_LAT = 111_320;

/** 1 Hz fixes along the path at a steady speed, with seeded noise that drifts slowly the way real GPS error does. */
function record(path: Path, speedMps: number, startMs: number, seed: number): GpsPoint[] {
  const rand = mulberry32(seed);
  const kx = M_PER_DEG_LAT * Math.cos((path[0]![1] * Math.PI) / 180);
  const out: GpsPoint[] = [];
  let driftX = 0;
  let driftY = 0;
  let toNext = 0;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]!;
    const [bx, by] = path[i]!;
    const len = Math.hypot((bx - ax) * kx, (by - ay) * M_PER_DEG_LAT);
    let pos = toNext;
    for (; pos <= len; pos += speedMps) {
      driftX = driftX * 0.95 + (rand() - 0.5) * 0.9;
      driftY = driftY * 0.95 + (rand() - 0.5) * 0.9;
      const f = len === 0 ? 0 : pos / len;
      out.push({
        lng: ax + (bx - ax) * f + driftX / kx,
        lat: ay + (by - ay) * f + driftY / M_PER_DEG_LAT,
        timestamp: startMs + out.length * 1000,
        accuracy: 4 + Math.round(rand() * 4),
        speed: speedMps,
      });
    }
    toNext = pos - len;
  }
  return out;
}

/** Removes everything a previous seed created. Real players' data is never touched. */
export async function clearDemo(db: Db): Promise<void> {
  const ids = (await db.collection<{ _id: string }>(SOCIAL_COLLECTIONS.users).find({ isDemo: true }).toArray()).map((u) => u._id);
  const posts = (await db.collection<{ _id: string }>(SOCIAL_COLLECTIONS.posts).find({ userId: { $in: ids } }).toArray()).map((p) => p._id);
  const byDemo = { $or: [{ userId: { $in: ids } }, { postId: { $in: posts } }] };
  await db.collection(SOCIAL_COLLECTIONS.likes).deleteMany(byDemo);
  await db.collection(SOCIAL_COLLECTIONS.comments).deleteMany(byDemo);
  await db.collection(SOCIAL_COLLECTIONS.posts).deleteMany({ userId: { $in: ids } });
  await db.collection(COLLECTIONS.territories).deleteMany({ ownerId: { $in: ids } });
  await db.collection(COLLECTIONS.captureEvents).deleteMany({ userId: { $in: ids } });
  await db.collection(SOCIAL_COLLECTIONS.users).deleteMany({ isDemo: true });
}

/** Replaces the demo players and their activities. `near` moves every shape so the sample area is centred there. */
export async function seedDemo(db: Db, social: SocialService, opts: { near?: { lat: number; lng: number }; now?: number } = {}): Promise<{ users: number; posts: number }> {
  await clearDemo(db);
  const now = opts.now ?? Date.now();
  const near = opts.near;
  const move = (path: Path): Path => {
    if (!near) return path;
    const stretch = Math.cos((SEED_ORIGIN.lat * Math.PI) / 180) / Math.cos((near.lat * Math.PI) / 180);
    return path.map(([lng, lat]) => [near.lng + (lng - SEED_ORIGIN.lng) * stretch, near.lat + (lat - SEED_ORIGIN.lat)] as const);
  };

  const users = new Map<string, string>();
  for (const name of new Set(ACTIVITIES.map((a) => a.user))) users.set(name, (await social.createUser(name, true)).id);

  for (const [i, a] of ACTIVITIES.entries()) {
    const start = new Date(now - a.daysAgo * 86_400_000);
    start.setHours(a.hour, 10 + i * 3, 0, 0);
    // Never in the future: "today at 06:00" moves back a day when it is still earlier than that.
    if (start.getTime() > now - 3_600_000) start.setDate(start.getDate() - 1);
    const points = record(move(a.path), a.speed, start.getTime(), 100 + i);
    const { post } = await social.share(users.get(a.user)!, { sessionId: DEMO_SESSION_PREFIX + a.key, activity: a.activity, title: a.title, caption: a.caption, movingS: points.length, hideEnds: false, points });
    const postedAt = points[points.length - 1]!.timestamp + 120_000;
    await db.collection<{ _id: string }>(SOCIAL_COLLECTIONS.posts).updateOne({ _id: post.id }, { $set: { createdAt: new Date(postedAt) } });
    for (const name of a.kudos) await social.setLike(post.id, users.get(name)!, true);
    for (const [j, [name, text]] of a.comments.entries()) {
      const c = await social.addComment(post.id, users.get(name)!, text);
      await db.collection<{ _id: string }>(SOCIAL_COLLECTIONS.comments).updateOne({ _id: c.id }, { $set: { createdAt: new Date(postedAt + (j + 1) * 600_000) } });
    }
  }
  return { users: users.size, posts: ACTIVITIES.length };
}
