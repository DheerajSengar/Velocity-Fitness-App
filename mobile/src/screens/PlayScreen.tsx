import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Mapbox from '@rnmapbox/maps';
import { useKeepAwake } from 'expo-keep-awake';
import { analyzeRoute, type ActivityType, type GpsPoint } from '@fitness/geo-engine';
import { checkEnv, readEnv } from '../config/env';
import { useTracking, type TrackingState } from '../tracking/useTracking';

const env = readEnv();
const envProblems = checkEnv(env);
// Never hand a secret token to the SDK: checkEnv reports sk.* tokens as a problem and we skip setting them.
if (envProblems.length === 0) void Mapbox.setAccessToken(env.mapboxAccessToken);

const ACTIVITIES: ActivityType[] = ['walking', 'running', 'cycling'];
const GREEN = '#1B7F5C';

function fmtDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}

function fmtDuration(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

const QUALITY_LABEL = { good: 'GPS good', fair: 'GPS fair', poor: 'GPS weak', searching: 'Searching for GPS…' } as const;

export function PlayScreen() {
  const [state, actions] = useTracking();
  const [activity, setActivity] = useState<ActivityType>('walking');
  const tracking = state.phase === 'tracking';
  // Only held while a route is being recorded: keeps the screen on so foreground-only mode keeps working.
  return (
    <View style={styles.root}>
      {tracking && <KeepAwake />}
      <MapArea state={state} />
      <View style={styles.panel}>
        {envProblems.map((p) => (
          <Banner key={p.variable} tone="error" text={`${p.variable}: ${p.message}`} />
        ))}
        {state.error && <Banner tone="error" text={state.error} />}
        {state.decision?.warnings.includes('background_not_granted') && state.decision.canTrack && (
          <Banner tone="warn" text='Background location is off. Tracking only works while this screen stays on. Choose "Allow all the time" in settings for lock-screen tracking.' />
        )}
        {state.decision?.warnings.includes('notifications_not_granted') && state.decision.canTrack && (
          <Banner tone="warn" text="Notifications are off, so the tracking notification may be hidden. Tracking still runs." />
        )}
        {state.phase === 'loading' && <Text style={styles.muted}>Opening local storage…</Text>}
        {state.phase === 'idle' && (
          <IdlePanel activity={activity} onActivity={setActivity} onStart={() => void actions.start(activity)} />
        )}
        {state.phase === 'tracking' && <TrackingPanel state={state} onStop={() => void actions.stop()} />}
        {state.phase === 'interrupted' && (
          <InterruptedPanel state={state} onResume={() => void actions.resume()} onFinish={() => void actions.stop()} onDiscard={() => void actions.discard()} />
        )}
        {state.phase === 'finished' && state.session && (
          <SummaryPanel activity={state.session.activity} points={state.finishedPoints} durationS={state.elapsedS} onDone={actions.dismissSummary} />
        )}
      </View>
    </View>
  );
}

function KeepAwake() {
  useKeepAwake();
  return null;
}

function MapArea({ state }: { state: TrackingState }) {
  const last = state.live.lastPoint;
  const line = useMemo(
    () => ({
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'LineString' as const, coordinates: state.live.line.map((c) => [c[0], c[1]]) },
    }),
    [state.live.line],
  );
  const hasLine = state.live.line.length >= 2;
  const position = useMemo(
    () => (last ? { type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: [last.lng, last.lat] } } : null),
    [last],
  );
  if (envProblems.length > 0) {
    return (
      <View style={[styles.map, styles.center]}>
        <Text style={styles.muted}>Map unavailable: fix the Mapbox token configuration (see banner).</Text>
      </View>
    );
  }
  return (
    <Mapbox.MapView style={styles.map} styleURL={Mapbox.StyleURL.Outdoors} logoEnabled={false} attributionEnabled scaleBarEnabled={false}>
      <Mapbox.Camera
        zoomLevel={16}
        {...(last ? { centerCoordinate: [last.lng, last.lat] } : {})}
        animationDuration={500}
        followUserLocation={!last}
      />
      {hasLine && (
        <Mapbox.ShapeSource id="route" shape={line}>
          <Mapbox.LineLayer id="route-line" style={{ lineColor: GREEN, lineWidth: 5, lineCap: 'round', lineJoin: 'round' }} />
        </Mapbox.ShapeSource>
      )}
      {position && (
        <Mapbox.ShapeSource id="position" shape={position}>
          <Mapbox.CircleLayer id="position-dot" style={{ circleRadius: 8, circleColor: '#2563EB', circleStrokeColor: '#FFFFFF', circleStrokeWidth: 3 }} />
        </Mapbox.ShapeSource>
      )}
    </Mapbox.MapView>
  );
}

function IdlePanel(props: { activity: ActivityType; onActivity: (a: ActivityType) => void; onStart: () => void }) {
  return (
    <View>
      <View style={styles.row}>
        {ACTIVITIES.map((a) => (
          <Pressable key={a} accessibilityRole="button" accessibilityState={{ selected: a === props.activity }} onPress={() => props.onActivity(a)} style={[styles.chip, a === props.activity && styles.chipOn]}>
            <Text style={[styles.chipText, a === props.activity && styles.chipTextOn]}>{a}</Text>
          </Pressable>
        ))}
      </View>
      <Button label="Start" onPress={props.onStart} />
    </View>
  );
}

function TrackingPanel({ state, onStop }: { state: TrackingState; onStop: () => void }) {
  return (
    <View>
      <View style={styles.statsRow}>
        <Stat label="Distance" value={fmtDistance(state.live.distanceM)} />
        <Stat label="Time" value={fmtDuration(state.elapsedS)} />
        <Stat label="Points" value={String(state.live.storedPoints)} />
      </View>
      <Text style={[styles.muted, state.quality === 'poor' || state.quality === 'searching' ? styles.warnText : null]}>
        {QUALITY_LABEL[state.quality]}
        {state.session?.trackingMode === 'foreground' ? ' · foreground-only mode' : ''}
      </Text>
      <Button label="Stop" tone="danger" onPress={onStop} />
    </View>
  );
}

function InterruptedPanel(props: { state: TrackingState; onResume: () => void; onFinish: () => void; onDiscard: () => void }) {
  return (
    <View>
      <Banner tone="warn" text="Tracking stopped while the app was closed or the phone restarted. Your route up to that point is saved." />
      <Text style={styles.muted}>
        {props.state.live.storedPoints} points · {fmtDistance(props.state.live.distanceM)} recorded
      </Text>
      <Button label="Resume tracking" onPress={props.onResume} />
      <Button label="Finish with what was recorded" tone="secondary" onPress={props.onFinish} />
      <Button label="Discard session" tone="danger" onPress={props.onDiscard} />
    </View>
  );
}

function SummaryPanel(props: { activity: ActivityType; points: readonly GpsPoint[]; durationS: number; onDone: () => void }) {
  // Local preview only. The server re-validates everything and is the sole authority on captures.
  const analysis = useMemo(() => analyzeRoute(props.points, props.activity), [props.points, props.activity]);
  const v = analysis.validation;
  return (
    <ScrollView style={styles.summary}>
      <Text style={styles.title}>Route recorded</Text>
      <Text style={styles.muted}>
        {fmtDistance(v.stats.distanceM)} · {fmtDuration(Math.max(props.durationS, Math.round(v.stats.durationS)))} · {props.points.length} points
      </Text>
      <Text style={styles.line}>Local check: {v.status.replace('_', ' ')}</Text>
      {v.reasons.map((r) => (
        <Text key={r.code} style={styles.muted}>
          • {r.message}
        </Text>
      ))}
      <Text style={styles.line}>Closed loops found: {analysis.loopDetection.loops.length}</Text>
      {analysis.loopDetection.loops.map((l, i) => (
        <Text key={i} style={styles.muted}>
          Loop {i + 1}: {Math.round(l.areaM2).toLocaleString()} m²
        </Text>
      ))}
      <Banner tone="info" text="Preview only. Nothing was submitted: uploading and territory capture are not connected yet, and the server will re-check this route." />
      <Button label="Done" onPress={props.onDone} />
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function Button(props: { label: string; onPress: () => void; tone?: 'primary' | 'secondary' | 'danger' }) {
  const tone = props.tone ?? 'primary';
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={[styles.button, tone === 'danger' && styles.buttonDanger, tone === 'secondary' && styles.buttonSecondary]}>
      <Text style={[styles.buttonText, tone === 'secondary' && styles.buttonTextSecondary]}>{props.label}</Text>
    </Pressable>
  );
}

function Banner({ tone, text }: { tone: 'error' | 'warn' | 'info'; text: string }) {
  return (
    <View style={[styles.banner, tone === 'error' ? styles.bannerError : tone === 'warn' ? styles.bannerWarn : styles.bannerInfo]}>
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFFFFF' },
  map: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#F3F4F6' },
  panel: { padding: 16, paddingBottom: 28, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: '#FFFFFF', maxHeight: '55%' },
  row: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  chip: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: '#D1D5DB', alignItems: 'center' },
  chipOn: { backgroundColor: GREEN, borderColor: GREEN },
  chipText: { color: '#111827', textTransform: 'capitalize', fontWeight: '600' },
  chipTextOn: { color: '#FFFFFF' },
  statsRow: { flexDirection: 'row', marginBottom: 8 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 24, fontWeight: '700', color: '#111827' },
  statLabel: { fontSize: 12, color: '#6B7280' },
  muted: { color: '#4B5563', marginVertical: 4 },
  warnText: { color: '#B45309' },
  title: { fontSize: 20, fontWeight: '700', color: '#111827' },
  line: { fontSize: 16, color: '#111827', marginTop: 8 },
  summary: { maxHeight: 360 },
  button: { marginTop: 10, paddingVertical: 14, borderRadius: 12, backgroundColor: GREEN, alignItems: 'center' },
  buttonDanger: { backgroundColor: '#B91C1C' },
  buttonSecondary: { backgroundColor: '#F3F4F6' },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  buttonTextSecondary: { color: '#111827' },
  banner: { padding: 10, borderRadius: 10, marginBottom: 8 },
  bannerError: { backgroundColor: '#FEE2E2' },
  bannerWarn: { backgroundColor: '#FEF3C7' },
  bannerInfo: { backgroundColor: '#E0F2FE' },
  bannerText: { color: '#111827', fontSize: 13 },
});
