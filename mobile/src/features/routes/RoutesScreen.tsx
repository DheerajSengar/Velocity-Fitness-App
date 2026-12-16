import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, LayoutAnimation, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import Mapbox from '@rnmapbox/maps';
import { smoothRing, type ActivityType } from '@fitness/geo-engine';
import { checkEnv, readEnv } from '../../shared/config/env';
import { getDemoCenter } from '../demo/demoCenter';
import { generateDemoTerritories, isDemoId } from '../demo/demoData';
import { TerritoryLayer } from '../map/TerritoryLayer';
import { useTerritories } from '../map/useTerritories';
import { analyzePlan, buildAutoLoop, type Coord, type LatLng } from '../planner/planner';
import type { RouteSummary } from './routeSummary';
import { distanceUnit, distanceValue, speedUnit, speedValue } from '../profile/profileLogic';
import { useSettings } from '../profile/settings';
import { useRoutes } from './useRoutes';
import { dayPart, fmtDuration } from '../community/format';
import { selection, success } from '../../shared/ui/haptics';
import { Chevron, Chip, HoldButton, PillButton, RoundButton, Stat, TargetIcon } from '../../shared/ui/primitives';
import { ABOVE_TABS, colors, fonts, insets } from '../../shared/ui/theme';

const envProblems = checkEnv(readEnv());

type Filter = 'all' | ActivityType;
type Mode = 'browse' | 'manual' | 'auto';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'walking', label: 'Walk' },
  { key: 'running', label: 'Run' },
];
const PLAN_ACTIVITIES: { key: ActivityType; label: string }[] = [
  { key: 'walking', label: 'Walk' },
  { key: 'running', label: 'Run' },
];
const AUTO_DISTANCES = [1000, 2000, 3000];
const VERB: Record<ActivityType, string> = { walking: 'Walk', running: 'Run', cycling: 'Ride' };

const fmtDate = (ts: number) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function boundsOf(coordLists: ReadonlyArray<ReadonlyArray<readonly [number, number]>>): { ne: [number, number]; sw: [number, number] } | null {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const list of coordLists) {
    for (const [lng, lat] of list) {
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
  }
  return Number.isFinite(minLng) ? { ne: [maxLng, maxLat], sw: [minLng, minLat] } : null;
}

export function RoutesScreen({ onBack, onOpenCommunity, onShare }: { onBack: () => void; onOpenCommunity: () => void; onShare: (sessionId: string) => void }) {
  const units = useSettings().settings.units;
  const { routes, loading, error, remove, loadDemo, clearDemo } = useRoutes();
  const [mode, setMode] = useState<Mode>('browse');
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [showRoutes, setShowRoutes] = useState(true);
  const [showTerritories, setShowTerritories] = useState(true);
  const world = useTerritories(showTerritories && envProblems.length === 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [demoNote, setDemoNote] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);

  // planner
  const [planActivity, setPlanActivity] = useState<ActivityType>('walking');
  const [manualPoints, setManualPoints] = useState<Coord[]>([]);
  const [autoDistance, setAutoDistance] = useState(1000);
  const [autoBearing, setAutoBearing] = useState(0);
  const [autoStart, setAutoStart] = useState<LatLng | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);

  const cameraRef = useRef<Mapbox.Camera>(null);

  // Hardware back closes the planner first, then leaves the screen.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mode !== 'browse') setMode('browse');
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, mode]);

  const visible = useMemo(() => routes.filter((r) => filter === 'all' || r.activity === filter), [routes, filter]);
  const selected = visible.find((r) => r.id === selectedId) ?? null;

  const autoPoints = useMemo<Coord[]>(() => (autoStart ? buildAutoLoop(autoStart, autoDistance, autoBearing) : []), [autoStart, autoDistance, autoBearing]);
  const planPoints = mode === 'auto' ? autoPoints : mode === 'manual' ? manualPoints : [];
  const plan = useMemo(() => analyzePlan(planPoints, planActivity), [planPoints, planActivity]);

  useEffect(() => {
    LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
  }, [selectedId, showTerritories, mode, expanded]);

  // Camera: frame the plan while planning, otherwise the selected route, otherwise everything visible.
  const sheetPadding = mode === 'browse' ? (expanded ? 420 : 300) : 340;
  useEffect(() => {
    const b = mode === 'auto' ? boundsOf([autoPoints]) : mode === 'manual' ? null : boundsOf(selected ? [selected.line] : visible.map((r) => r.line));
    if (b) cameraRef.current?.fitBounds(b.ne, b.sw, [130, 60, sheetPadding, 60], 700);
  }, [selected, visible.length, filter, mode, autoPoints, sheetPadding]); // eslint-disable-line react-hooks/exhaustive-deps

  const lines = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: visible
        .filter((r) => r.line.length >= 2)
        .map((r) => ({
          type: 'Feature' as const,
          properties: { selected: r.id === selectedId ? 1 : 0 },
          geometry: { type: 'LineString' as const, coordinates: r.line.map((c) => [c[0], c[1]]) },
        })),
    }),
    [visible, selectedId],
  );

  // Outlines of your own loops that could be claimed. Land people actually hold comes from the server (`world`).
  const territories = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: visible
        .filter((r) => r.eligible)
        .flatMap((r) => r.loops)
        .map((l) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [smoothRing(l.ring)] } })),
    }),
    [visible],
  );
  const territoryCount = territories.features.length;

  // Synthetic neighbours, shown only while demo routes exist. They are invented and labelled as such.
  const demoCenterRoute = routes.find((r) => r.id === 'demo-walk-loop');
  const demoActive = routes.some((r) => isDemoId(r.id));
  const demoTerritories = useMemo(() => {
    const c = demoCenterRoute?.line[0];
    return c ? generateDemoTerritories({ lat: c[1], lng: c[0] }) : [];
  }, [demoCenterRoute]);
  const demoShapes = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: demoTerritories.map((d) => ({ type: 'Feature' as const, properties: { color: d.color }, geometry: { type: 'Polygon' as const, coordinates: [smoothRing(d.ring)] } })),
    }),
    [demoTerritories],
  );
  const demoLabels = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: demoTerritories.map((d) => {
        const pts = d.ring.slice(0, -1);
        const lng = pts.reduce((a, p) => a + p[0], 0) / pts.length;
        const lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        return { type: 'Feature' as const, properties: { owner: d.owner }, geometry: { type: 'Point' as const, coordinates: [lng, lat] } };
      }),
    }),
    [demoTerritories],
  );

  // Planner geometry for the map.
  const planLine = useMemo(
    () => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: [...planPoints, ...(planPoints.length >= 3 ? [planPoints[0]!] : [])] } }),
    [planPoints],
  );
  const planFill = useMemo(
    () => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [[...planPoints, planPoints[0] ?? [0, 0]]] } }),
    [planPoints],
  );
  const planDots = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: planPoints.map((p, i) => ({ type: 'Feature' as const, properties: { first: i === 0 ? 1 : 0 }, geometry: { type: 'Point' as const, coordinates: p } })),
    }),
    [planPoints],
  );

  const runDemo = async (fn: () => Promise<unknown>, note: (r: unknown) => string | null) => {
    setDemoBusy(true);
    try {
      setDemoNote(note(await fn()));
    } catch (e) {
      setDemoNote(e instanceof Error ? e.message : String(e));
    } finally {
      setDemoBusy(false);
    }
  };

  const startAuto = async () => {
    setMode('auto');
    setAutoError(null);
    setSelectedId(null);
    const { center, fromDevice } = await getDemoCenter();
    if (!fromDevice) {
      setAutoStart(null);
      setAutoError('Your location is not available, so a loop cannot be built from where you are. Turn on location and try again.');
      return;
    }
    setAutoStart(center);
    success();
  };

  const startManual = () => {
    selection();
    setMode('manual');
    setManualPoints([]);
    setSelectedId(null);
  };

  const planning = mode !== 'browse';
  return (
    <View style={styles.root}>
      {envProblems.length > 0 ? (
        <View style={[StyleSheet.absoluteFill, styles.center]}>
          <Text style={styles.dim}>Map unavailable: fix the Mapbox token configuration.</Text>
        </View>
      ) : (
        <Mapbox.MapView
          style={StyleSheet.absoluteFill}
          styleURL={Mapbox.StyleURL.Dark}
          logoEnabled={false}
          scaleBarEnabled={false}
          compassEnabled={false}
          attributionPosition={{ top: insets.top + 73, right: 70 }}
          onPress={(e) => {
            if (mode !== 'manual' || e.geometry.type !== 'Point') return;
            const [lng, lat] = e.geometry.coordinates as [number, number];
            selection();
            setManualPoints((p) => [...p, [lng, lat]]);
          }}
          onMapIdle={({ properties: { bounds } }) => world.onViewChanged([bounds.sw[0]!, bounds.sw[1]!, bounds.ne[0]!, bounds.ne[1]!])}
        >
          <Mapbox.Camera ref={cameraRef} zoomLevel={14} animationDuration={600} />
          <TerritoryLayer territories={showTerritories ? world.territories : []} />
          {showTerritories && territoryCount > 0 && (
            <Mapbox.ShapeSource id="territories" shape={territories}>
              <Mapbox.FillLayer id="territories-fill" style={{ fillColor: colors.accent, fillOpacity: 0.14 }} />
              <Mapbox.LineLayer id="territories-edge" style={{ lineColor: colors.accentLight, lineWidth: 1.5, lineDasharray: [2, 2] }} />
            </Mapbox.ShapeSource>
          )}
          {showTerritories && demoActive && demoTerritories.length > 0 && (
            <>
              <Mapbox.ShapeSource id="demo-territories" shape={demoShapes}>
                <Mapbox.FillLayer id="demo-territories-fill" style={{ fillColor: ['get', 'color'], fillOpacity: 0.4 }} />
                <Mapbox.LineLayer id="demo-territories-edge" style={{ lineColor: ['get', 'color'], lineWidth: 2 }} />
              </Mapbox.ShapeSource>
              <Mapbox.ShapeSource id="demo-labels" shape={demoLabels}>
                <Mapbox.SymbolLayer id="demo-labels-text" style={{ textField: ['get', 'owner'], textSize: 12, textColor: '#FFFFFF', textHaloColor: '#000000', textHaloWidth: 1.2 }} />
              </Mapbox.ShapeSource>
            </>
          )}
          {showRoutes && lines.features.length > 0 && (
            <Mapbox.ShapeSource id="routes" shape={lines}>
              <Mapbox.LineLayer
                id="routes-line"
                style={{
                  lineColor: ['case', ['==', ['get', 'selected'], 1], colors.accent, '#5370C9'],
                  lineOpacity: ['case', ['==', ['get', 'selected'], 1], 1, selectedId ? 0.35 : planning ? 0.4 : 0.85],
                  lineWidth: ['case', ['==', ['get', 'selected'], 1], 6, 4],
                  lineCap: 'round',
                  lineJoin: 'round',
                }}
              />
            </Mapbox.ShapeSource>
          )}
          {planning && planPoints.length >= 3 && plan.problems.length === 0 && (
            <Mapbox.ShapeSource id="plan-fill" shape={planFill}>
              <Mapbox.FillLayer id="plan-fill-layer" style={{ fillColor: colors.accent, fillOpacity: 0.18 }} />
            </Mapbox.ShapeSource>
          )}
          {planning && planPoints.length >= 2 && (
            <Mapbox.ShapeSource id="plan-line" shape={planLine}>
              <Mapbox.LineLayer id="plan-line-layer" style={{ lineColor: '#FFFFFF', lineWidth: 3, lineDasharray: [2, 1.5], lineCap: 'round', lineJoin: 'round' }} />
            </Mapbox.ShapeSource>
          )}
          {planning && planPoints.length > 0 && (
            <Mapbox.ShapeSource id="plan-dots" shape={planDots}>
              <Mapbox.CircleLayer
                id="plan-dots-layer"
                style={{
                  circleRadius: ['case', ['==', ['get', 'first'], 1], 8, 5],
                  circleColor: ['case', ['==', ['get', 'first'], 1], colors.accent, '#FFFFFF'],
                  circleStrokeColor: '#050A1E',
                  circleStrokeWidth: 2,
                }}
              />
            </Mapbox.ShapeSource>
          )}
          <Mapbox.LocationPuck puckBearingEnabled puckBearing="heading" pulsing={{ isEnabled: true, color: '#FFFFFF', radius: 'accuracy' }} />
        </Mapbox.MapView>
      )}

      {/* top bar */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            selection();
            if (mode === 'browse') onBack();
            else setMode('browse');
          }}
          style={styles.backBtn}
        >
          <Chevron direction="left" />
          <Text style={styles.backText}>BACK</Text>
        </Pressable>
        <View style={[styles.tab, styles.tabOn]}>
          <Text style={[styles.tabText, { color: colors.accentLight }]}>My Routes</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            selection();
            onOpenCommunity();
          }}
          style={styles.tab}
        >
          <Text style={styles.tabText}>Shared</Text>
        </Pressable>
      </View>
      {!planning && (
        <View style={styles.filters}>
          {FILTERS.map((f) => (
            <Pressable
              key={f.key}
              accessibilityRole="button"
              onPress={() => {
                selection();
                setFilter(f.key);
                setSelectedId(null);
              }}
              style={[styles.filter, filter === f.key && styles.filterOn]}
            >
              <Text style={[styles.filterText, filter === f.key && { color: colors.accentText }]}>{f.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.topRight}>
        <RoundButton label="Show all routes" onPress={() => setSelectedId(null)}>
          <TargetIcon />
        </RoundButton>
      </View>

      {/* bottom sheet */}
      <View style={styles.sheet}>
        {planning ? (
          <PlannerPanel
            mode={mode}
            activity={planActivity}
            onActivity={setPlanActivity}
            plan={plan}
            pointCount={planPoints.length}
            autoDistance={autoDistance}
            onAutoDistance={setAutoDistance}
            onRotate={() => setAutoBearing((b) => (b + 45) % 360)}
            autoError={autoError}
            onUndo={() => setManualPoints((p) => p.slice(0, -1))}
            onClear={() => setManualPoints([])}
            onClose={() => setMode('browse')}
          />
        ) : (
          <>
            <Pressable accessibilityRole="button" onPress={() => setExpanded((e) => !e)} style={styles.tabHandle}>
              <Text style={styles.sheetTitle}>{selected ? 'ROUTE' : 'ALL ROUTES'}</Text>
              <Chevron direction={expanded ? 'down' : 'up'} size={7} />
            </Pressable>
            <View style={styles.toggles}>
              <Toggle label="My routes" value={showRoutes} onChange={setShowRoutes} />
              <Toggle label="Territories" value={showTerritories} onChange={setShowTerritories} />
            </View>
            {showTerritories && (
              <Text style={styles.note}>
                {world.failed ? 'Could not load territories from the server. ' : 'Solid areas are held by players. '}
                {territoryCount > 0 ? `Dashed outlines are your own ${territoryCount === 1 ? 'loop' : `${territoryCount} loops`}: share a route to claim it.` : 'Close a loop on a walk or run to claim your own.'}
                {demoActive ? ' DEMO neighbours are invented.' : ''}
              </Text>
            )}

            {(expanded || selected) &&
              (selected ? (
                <SelectedCard route={selected} onShare={() => onShare(selected.id)} onClose={() => setSelectedId(null)} onDelete={async () => { await remove(selected.id); setSelectedId(null); }} />
              ) : (
                <ScrollView style={styles.list} showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {error && <Text style={[styles.note, { color: colors.danger }]}>{error}</Text>}
                  {!loading && visible.length === 0 && !error && (
                    <Text style={styles.note}>{routes.length === 0 ? 'No routes yet. Finish a walk or run and it will appear here.' : 'No routes for this activity.'}</Text>
                  )}
                  {loading && visible.length === 0 && <Text style={styles.note}>Loading routes…</Text>}
                  {visible.map((r) => (
                    <Pressable key={r.id} accessibilityRole="button" onPress={() => setSelectedId(r.id)} style={styles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>{dayPart(r.startedAt)} {VERB[r.activity]}</Text>
                        <Text style={styles.rowMeta}>
                          {fmtDate(r.startedAt)} · {distanceValue(r.distanceM, units)} {distanceUnit(units).toLowerCase()} · {fmtDuration(r.durationS)}
                        </Text>
                      </View>
                      {r.loops.length > 0 && <Chip tone={r.eligible ? 'green' : 'dark'} text={`${r.loops.length} loop${r.loops.length === 1 ? '' : 's'}`} />}
                    </Pressable>
                  ))}
                  {__DEV__ && (
                    <View style={styles.demoRow}>
                      <Text style={[styles.note, { flex: 1 }]}>{demoNote ?? (demoActive ? 'DEMO data is loaded (synthetic, not real activity).' : 'Test data: add synthetic routes to try this screen.')}</Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={demoBusy}
                        onPress={() => void runDemo(loadDemo, (r) => ((r as { fromDevice: boolean }).fromDevice ? 'Demo routes added around your location.' : 'Demo routes added in Delhi (location unavailable).'))}
                        style={styles.demoBtn}
                      >
                        <Text style={styles.demoBtnText}>{demoActive ? 'RELOAD DEMO' : 'LOAD DEMO DATA'}</Text>
                      </Pressable>
                      {demoActive && (
                        <Pressable accessibilityRole="button" disabled={demoBusy} onPress={() => void runDemo(clearDemo, () => 'Demo data cleared.')} style={[styles.demoBtn, { backgroundColor: colors.panel }]}>
                          <Text style={[styles.demoBtnText, { color: colors.mutedText }]}>CLEAR</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </ScrollView>
              ))}

            <View style={styles.actions}>
              <SlantButton label="Manual" tone="muted" onPress={startManual} />
              <SlantButton label="Auto-build" tone="accent" onPress={() => void startAuto()} grow />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Text style={styles.toggleText}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ false: colors.muted, true: colors.accent }} thumbColor="#FFFFFF" />
    </View>
  );
}

/** Parallelogram button like the reference: the shape is skewed, the label is not. */
function SlantButton({ label, tone, onPress, grow }: { label: string; tone: 'muted' | 'accent'; onPress: () => void; grow?: boolean }) {
  const accent = tone === 'accent';
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ flex: grow ? 1.5 : 1 }, pressed && { opacity: 0.8 }]}>
      <View style={[styles.slant, { backgroundColor: accent ? colors.accent : colors.muted }]} />
      <Text style={[styles.slantText, { color: accent ? colors.accentText : colors.mutedText }]}>{label}</Text>
    </Pressable>
  );
}

function SelectedCard({ route, onClose, onDelete, onShare }: { route: RouteSummary; onClose: () => void; onDelete: () => void; onShare: () => void }) {
  const units = useSettings().settings.units;
  const avg = route.durationS > 0 ? speedValue(route.distanceM / route.durationS, units) : '0.0';
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={styles.rowTitle}>{dayPart(route.startedAt)} {VERB[route.activity]} · {fmtDate(route.startedAt)}</Text>
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
          <Text style={[styles.rowMeta, { color: colors.accentLight }]}>ALL ROUTES</Text>
        </Pressable>
      </View>
      <View style={styles.stats}>
        <Stat label="Distance" value={distanceValue(route.distanceM, units)} unit={distanceUnit(units)} />
        <Stat label="Duration" value={fmtDuration(route.durationS)} />
        <Stat label="Avg. speed" value={avg} unit={speedUnit(units)} />
      </View>
      <Text style={styles.rowMeta}>
        Local check: {route.status.replace('_', ' ')} · {route.loops.length} closed loop{route.loops.length === 1 ? '' : 's'}
        {route.areaM2 > 0 ? ` · ${Math.round(route.areaM2).toLocaleString('en-US')} m²` : ''}
      </Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <HoldButton flex label="Hold to delete" onComplete={onDelete} />
        {!isDemoId(route.id) && <PillButton flex label="Share" onPress={onShare} />}
      </View>
    </View>
  );
}

function PlannerPanel(props: {
  mode: 'manual' | 'auto';
  activity: ActivityType;
  onActivity: (a: ActivityType) => void;
  plan: ReturnType<typeof analyzePlan>;
  pointCount: number;
  autoDistance: number;
  onAutoDistance: (m: number) => void;
  onRotate: () => void;
  autoError: string | null;
  onUndo: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { plan } = props;
  const units = useSettings().settings.units;
  const manual = props.mode === 'manual';
  return (
    <View style={{ gap: 12 }}>
      <View style={styles.handle} />
      <Text style={[styles.sheetTitle, { alignSelf: 'center' }]}>{manual ? 'MANUAL ROUTE' : 'AUTO-BUILD'}</Text>
      <View style={styles.chipRow}>
        {PLAN_ACTIVITIES.map((a) => (
          <Pressable key={a.key} accessibilityRole="button" onPress={() => props.onActivity(a.key)} style={[styles.filter, props.activity === a.key && styles.filterOn]}>
            <Text style={[styles.filterText, props.activity === a.key && { color: colors.accentText }]}>{a.label}</Text>
          </Pressable>
        ))}
        {!manual &&
          AUTO_DISTANCES.map((m) => (
            <Pressable key={m} accessibilityRole="button" onPress={() => props.onAutoDistance(m)} style={[styles.filter, props.autoDistance === m && styles.filterOn]}>
              <Text style={[styles.filterText, props.autoDistance === m && { color: colors.accentText }]}>{m / 1000} km</Text>
            </Pressable>
          ))}
      </View>
      {props.autoError ? (
        <Text style={[styles.note, { color: colors.orange }]}>{props.autoError}</Text>
      ) : (
        <>
          <Text style={styles.note}>
            {manual ? (props.pointCount === 0 ? 'Tap the map to drop points. The shape closes back to your first point.' : `${props.pointCount} point${props.pointCount === 1 ? '' : 's'} placed.`) : 'A round loop from where you are. It is a shape, not snapped to roads: adjust it to safe paths.'}
          </Text>
          <View style={styles.stats}>
            <Stat label="Distance" value={distanceValue(plan.closedDistanceM, units)} unit={distanceUnit(units)} />
            <Stat label="Area" value={Math.round(plan.areaM2).toLocaleString('en-US')} unit="M²" />
          </View>
          <View style={styles.chipRow}>
            <Chip tone={plan.meetsDistance ? 'green' : 'orange'} text={`≥ ${plan.minDistanceM} m ${plan.meetsDistance ? 'ok' : 'short'}`} />
            <Chip tone={plan.meetsArea ? 'green' : 'orange'} text={`≥ ${plan.minAreaM2.toLocaleString('en-US')} m² ${plan.meetsArea ? 'ok' : 'small'}`} />
          </View>
          {plan.problems.length > 0 && props.pointCount >= 3 && <Text style={[styles.note, { color: colors.orange }]}>Shape problem: {plan.problems[0]}</Text>}
          <Text style={styles.note}>Preview only: a plan is not saved, and a capture depends on the GPS trace you actually record.</Text>
        </>
      )}
      <View style={styles.actions}>
        {manual ? (
          <>
            <SlantButton label="Undo" tone="muted" onPress={props.onUndo} />
            <SlantButton label="Clear" tone="muted" onPress={props.onClear} />
          </>
        ) : (
          <SlantButton label="Rotate" tone="muted" onPress={props.onRotate} />
        )}
        <SlantButton label="Done" tone="accent" onPress={props.onClose} grow />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  dim: { color: colors.dim, fontFamily: fonts.regular, textAlign: 'center' },
  topBar: { position: 'absolute', top: insets.top, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 6, borderRadius: 26, backgroundColor: colors.overlay },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 40 },
  backText: { color: colors.text, fontFamily: fonts.bold, letterSpacing: 1 },
  tab: { paddingHorizontal: 16, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: colors.accentDeep },
  tabText: { color: colors.mutedText, fontFamily: fonts.semibold, fontSize: 14 },
  filters: { position: 'absolute', top: insets.top + 62, left: 16, flexDirection: 'row', gap: 6 },
  filter: { paddingHorizontal: 14, height: 32, borderRadius: 16, backgroundColor: colors.panel, alignItems: 'center', justifyContent: 'center' },
  filterOn: { backgroundColor: colors.accent },
  filterText: { color: colors.mutedText, fontFamily: fonts.bold, fontSize: 12 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  topRight: { position: 'absolute', top: insets.top + 62, right: 16 },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: colors.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 16, paddingTop: 10, paddingBottom: ABOVE_TABS, gap: 12, maxHeight: '66%' },
  handle: { alignSelf: 'center', width: 44, height: 4, borderRadius: 2, backgroundColor: colors.muted },
  tabHandle: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingVertical: 6 },
  sheetTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 14, letterSpacing: 1.5 },
  toggles: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toggleText: { color: colors.text, fontFamily: fonts.regular, fontSize: 14 },
  note: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
  list: { maxHeight: 220 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 16, backgroundColor: colors.panel },
  rowTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 15 },
  rowMeta: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 12, marginTop: 3 },
  stats: { flexDirection: 'row' },
  actions: { flexDirection: 'row', gap: 8 },
  slant: { height: 54, borderRadius: 12, transform: [{ skewX: '-12deg' }] },
  slantText: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, textAlign: 'center', textAlignVertical: 'center', lineHeight: 54, fontFamily: fonts.bold, fontSize: 15 },
  demoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  demoBtn: { paddingHorizontal: 12, height: 36, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  demoBtnText: { color: colors.accentText, fontFamily: fonts.bold, fontSize: 11, letterSpacing: 0.8 },
});
