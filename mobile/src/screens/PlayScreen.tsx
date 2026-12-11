import { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Mapbox from '@rnmapbox/maps';
import { useKeepAwake } from 'expo-keep-awake';
import { analyzeRoute, type ActivityType, type DetectedLoop, type GpsPoint } from '@fitness/geo-engine';
import { checkEnv, readEnv } from '../config/env';
import { smoothLine } from '../map/smoothLine';
import { distanceUnit, distanceValue, speedUnit, speedValue } from '../profile/profileLogic';
import { useSettings } from '../profile/settings';
import { estimateLiveArea } from '../tracking/liveArea';
import { gpsQuality } from '../tracking/liveTrack';
import { useTracking, type TrackingState } from '../tracking/useTracking';
import { Avatar } from '../ui/components';
import { AreaReadout, Chevron, Chip, HoldButton, PauseIcon, PillButton, PlayIcon, RoundButton, Stat, TargetIcon } from '../ui/primitives';
import { colors, fonts, insets } from '../ui/theme';

const env = readEnv();
const envProblems = checkEnv(env);
// Never hand a secret token to the SDK: checkEnv reports sk.* tokens as a problem and we skip setting them.
if (envProblems.length === 0) void Mapbox.setAccessToken(env.mapboxAccessToken);

const ACTIVITIES: { key: ActivityType; label: string }[] = [
  { key: 'walking', label: 'Walk' },
  { key: 'running', label: 'Run' },
];
const VERB: Record<ActivityType, string> = { walking: 'Walk', running: 'Run', cycling: 'Ride' };
const START_PROMPT: Record<ActivityType, string> = { walking: 'START WALKING!', running: 'START RUNNING!', cycling: 'START MOVING!' };


function fmtDuration(s: number, pad = false): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${pad ? String(m).padStart(2, '0') : m}:${ss}`;
}

function dayPart(ts: number): string {
  const h = new Date(ts).getHours();
  return h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
}

function loopsToGeoJson(loops: readonly DetectedLoop[]) {
  return {
    type: 'FeatureCollection' as const,
    features: loops.map((l) => ({
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'Polygon' as const, coordinates: [l.ring.map((c) => [c[0], c[1]])] },
    })),
  };
}

export function PlayScreen({ onOpenRoutes, onOpenProfile }: { onOpenRoutes: () => void; onOpenProfile: () => void }) {
  const [state, actions] = useTracking();
  const { settings } = useSettings();
  // Until the user picks one on this screen, the default from Settings applies (it may load a moment after mount).
  const [chosen, setChosen] = useState<ActivityType | null>(null);
  const activity: ActivityType = chosen ?? settings.defaultActivity;
  const setActivity = setChosen;
  const [follow, setFollow] = useState(true);
  const cameraRef = useRef<Mapbox.Camera>(null);

  // Smooth sheet transitions between idle / tracking / paused / summary.
  useEffect(() => {
    LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
  }, [state.phase]);

  // Frame the finished route once.
  useEffect(() => {
    if (state.phase !== 'finished' || state.live.line.length < 2) return;
    const lngs = state.live.line.map((c) => c[0]);
    const lats = state.live.line.map((c) => c[1]);
    setFollow(false);
    cameraRef.current?.fitBounds([Math.max(...lngs), Math.max(...lats)], [Math.min(...lngs), Math.min(...lats)], [120, 60, 420, 60], 700);
  }, [state.phase, state.live.line]);

  const recording = state.phase === 'tracking';
  const showMapControls = state.phase !== 'finished';
  return (
    <View style={styles.root}>
      {recording && <KeepAwake />}
      <MapArea state={state} cameraRef={cameraRef} follow={follow} onUserMoved={() => setFollow(false)} />

      {showMapControls && (
        <TopBar
          activity={activity}
          locked={state.phase !== 'idle'}
          onActivity={setActivity}
          sessionActivity={state.session?.activity}
          name={settings.name}
          onProfile={onOpenProfile}
        />
      )}
      {showMapControls && <GpsBadge state={state} />}
      {showMapControls && (
        <View style={styles.topRight}>
          <RoundButton label="Centre on me" onPress={() => setFollow(true)}>
            <TargetIcon />
          </RoundButton>
        </View>
      )}

      <View style={styles.bottom} pointerEvents="box-none">
        {showMapControls && !follow && (
          <Pressable accessibilityRole="button" onPress={() => setFollow(true)} style={styles.recentre}>
            <TargetIcon size={20} />
            <Text style={styles.recentreText}>RE-CENTRE</Text>
          </Pressable>
        )}
        <Messages state={state} />
        {state.phase === 'loading' && (
          <Sheet>
            <Text style={styles.dim}>Opening local storage…</Text>
          </Sheet>
        )}
        {state.phase === 'idle' && (
          <View style={styles.startRow}>
            <PillButton tone="muted" label="Routes" onPress={onOpenRoutes} style={styles.routesBtn} />
            <PillButton label="Start" onPress={() => void actions.start(activity)} flex style={styles.startBtn} />
          </View>
        )}
        {state.phase === 'tracking' && <ActiveSheet state={state} onPause={() => void actions.pause()} />}
        {state.phase === 'paused' && (
          <ActiveSheet state={state} paused onResume={() => void actions.resume()} onFinish={() => void actions.stop()} />
        )}
        {state.phase === 'interrupted' && (
          <InterruptedSheet state={state} onResume={() => void actions.resume()} onFinish={() => void actions.stop()} onDiscard={() => void actions.discard()} />
        )}
        {state.phase === 'finished' && state.session && <SummarySheet state={state} points={state.finishedPoints} onDone={actions.dismissSummary} />}
      </View>
    </View>
  );
}

function KeepAwake() {
  useKeepAwake();
  return null;
}

/* ---------------- map ---------------- */

function MapArea(props: { state: TrackingState; cameraRef: React.RefObject<Mapbox.Camera | null>; follow: boolean; onUserMoved: () => void }) {
  const { state } = props;
  const line = useMemo(
    () => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: smoothLine(state.live.line) } }),
    [state.live.line],
  );
  const loops = useMemo(() => loopsToGeoJson(state.area.loops), [state.area.loops]);
  if (envProblems.length > 0) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Text style={styles.dim}>Map unavailable: fix the Mapbox token configuration.</Text>
      </View>
    );
  }
  return (
    <Mapbox.MapView
      style={StyleSheet.absoluteFill}
      styleURL={Mapbox.StyleURL.Dark}
      logoEnabled={false}
      scaleBarEnabled={false}
      attributionPosition={{ top: insets.top + 4, right: 70 }}
      compassEnabled={false}
      onCameraChanged={(s) => {
        if (s.gestures.isGestureActive) props.onUserMoved();
      }}
    >
      <Mapbox.Camera ref={props.cameraRef} zoomLevel={17} followUserLocation={props.follow} followZoomLevel={17} animationDuration={600} />
      {state.area.loops.length > 0 && (
        <Mapbox.ShapeSource id="loops" shape={loops}>
          <Mapbox.FillLayer id="loops-fill" style={{ fillColor: colors.accent, fillOpacity: 0.22 }} />
          <Mapbox.LineLayer id="loops-edge" style={{ lineColor: colors.accent, lineWidth: 2 }} />
        </Mapbox.ShapeSource>
      )}
      {state.live.line.length >= 2 && (
        <Mapbox.ShapeSource id="route" shape={line}>
          <Mapbox.LineLayer id="route-casing" style={{ lineColor: '#050A1E', lineWidth: 9, lineCap: 'round', lineJoin: 'round' }} />
          <Mapbox.LineLayer id="route-line" style={{ lineColor: colors.accent, lineWidth: 5, lineCap: 'round', lineJoin: 'round' }} />
        </Mapbox.ShapeSource>
      )}
      {/* Navigation arrow: rotates with the compass heading, even while standing still. It uses the map SDK's own
          location source, so it shows before tracking starts; the recorded route is unaffected. */}
      <Mapbox.LocationPuck puckBearingEnabled puckBearing="heading" pulsing={{ isEnabled: true, color: '#FFFFFF', radius: 'accuracy' }} />
    </Mapbox.MapView>
  );
}

/* ---------------- overlays ---------------- */

function TopBar(props: { activity: ActivityType; locked: boolean; onActivity: (a: ActivityType) => void; sessionActivity?: ActivityType; name: string; onProfile: () => void }) {
  const [open, setOpen] = useState(false);
  const shown = props.locked && props.sessionActivity ? props.sessionActivity : props.activity;
  const label = ACTIVITIES.find((a) => a.key === shown)?.label ?? '';
  return (
    <View style={styles.topBar}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Avatar name={props.name} size={44} onPress={props.onProfile} />
      <Pressable
        accessibilityRole="button"
        disabled={props.locked}
        onPress={() => setOpen((o) => !o)}
        style={styles.activityPill}
      >
        <Text style={styles.activityText}>{label}</Text>
        {!props.locked && <Chevron />}
      </Pressable>
      </View>
      {open && !props.locked && (
        <View style={styles.dropdown}>
          {ACTIVITIES.map((a) => (
            <Pressable
              key={a.key}
              accessibilityRole="button"
              onPress={() => {
                props.onActivity(a.key);
                setOpen(false);
              }}
              style={styles.dropdownItem}
            >
              <Text style={[styles.dropdownText, a.key === props.activity && { color: colors.accentLight }]}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function GpsBadge({ state }: { state: TrackingState }) {
  // Before recording there is no fix of ours, so show the badge only once we have one or while recording.
  if (state.phase === 'idle' || state.phase === 'loading') return null;
  const q = state.quality;
  const text = q === 'searching' ? 'GPS…' : q === 'poor' ? 'GPS WEAK' : 'GPS';
  const tone = q === 'good' || q === 'fair' ? 'green' : 'orange';
  return (
    <View style={styles.gps}>
      <Chip text={text} tone={tone} />
    </View>
  );
}

function Messages({ state }: { state: TrackingState }) {
  const items: { key: string; tone: 'error' | 'warn'; text: string }[] = [];
  envProblems.forEach((p) => items.push({ key: p.variable, tone: 'error', text: `${p.variable}: ${p.message}` }));
  if (state.error) items.push({ key: 'err', tone: 'error', text: state.error });
  if (state.decision?.canTrack && state.decision.warnings.includes('background_not_granted')) {
    items.push({ key: 'bg', tone: 'warn', text: 'Background location is off: tracking only works while this screen stays on. Choose "Allow all the time" in settings.' });
  }
  if (items.length === 0) return null;
  return (
    <View style={styles.messages}>
      {items.map((i) => (
        <View key={i.key} style={[styles.message, i.tone === 'error' ? { backgroundColor: '#3A1212' } : { backgroundColor: '#3A2A10' }]}>
          <Text style={[styles.messageText, { color: i.tone === 'error' ? '#FF9A9A' : colors.orange }]}>{items.length ? i.text : ''}</Text>
        </View>
      ))}
    </View>
  );
}

function Sheet({ children }: { children: React.ReactNode }) {
  return <View style={styles.sheet}>{children}</View>;
}

/* ---------------- sheets ---------------- */

function ActiveSheet(props: { state: TrackingState; paused?: boolean; onPause?: () => void; onResume?: () => void; onFinish?: () => void }) {
  const { state } = props;
  const { settings } = useSettings();
  const units = settings.units;
  const activity = state.session?.activity ?? 'walking';
  const moving = state.live.speedMps > 0;
  return (
    <Sheet>
      <AreaReadout areaM2={state.area.areaM2} />
      <Chip text={moving ? 'MOVING' : START_PROMPT[activity]} tone="blue" />
      {props.paused && <View style={styles.pausedBanner}><PauseIcon color={colors.orangeText} size={11} /><Text style={styles.pausedText}>PAUSED</Text></View>}
      <View style={styles.statsRow}>
        <Stat label="Distance" value={distanceValue(state.live.distanceM, units)} unit={distanceUnit(units)} />
        <Stat label="Duration" value={fmtDuration(state.elapsedS)} />
        <Stat label="Speed" value={speedValue(state.live.speedMps, units)} unit={speedUnit(units)} />
      </View>
      {props.paused ? (
        <View style={styles.buttonRow}>
          <PillButton flex tone="muted" label={`Resume ${VERB[activity].toLowerCase()}`} icon={<PlayIcon color={colors.mutedText} size={13} />} onPress={props.onResume!} />
          <HoldButton flex label="Hold to finish" onComplete={props.onFinish!} />
        </View>
      ) : (
        <PillButton tone="muted" label={`Pause ${VERB[activity].toLowerCase()}`} icon={<PauseIcon color={colors.mutedText} />} onPress={props.onPause!} />
      )}
    </Sheet>
  );
}

function InterruptedSheet(props: { state: TrackingState; onResume: () => void; onFinish: () => void; onDiscard: () => void }) {
  const { state } = props;
  const units = useSettings().settings.units;
  return (
    <Sheet>
      <Chip text="Tracking stopped" tone="orange" />
      <Text style={styles.note}>Tracking stopped while the app was closed or the phone restarted. Your route up to that point is saved.</Text>
      <View style={styles.statsRow}>
        <Stat label="Distance" value={distanceValue(state.live.distanceM, units)} unit={distanceUnit(units)} />
        <Stat label="Points" value={String(state.live.storedPoints)} />
      </View>
      <PillButton tone="muted" label="Resume tracking" icon={<PlayIcon color={colors.mutedText} size={13} />} onPress={props.onResume} />
      <View style={styles.buttonRow}>
        <HoldButton flex label="Hold to finish" onComplete={props.onFinish} />
        <PillButton flex tone="ghost" label="Discard" onPress={props.onDiscard} />
      </View>
    </Sheet>
  );
}

function SummarySheet(props: { state: TrackingState; points: readonly GpsPoint[]; onDone: () => void }) {
  const { state } = props;
  const session = state.session!;
  // Local preview only. The server re-validates everything and is the sole authority on captures.
  const analysis = useMemo(() => analyzeRoute(props.points, session.activity), [props.points, session.activity]);
  const area = useMemo(() => estimateLiveArea(props.points, session.activity), [props.points, session.activity]);
  const v = analysis.validation;
  const units = useSettings().settings.units;
  const avg = state.elapsedS > 0 ? speedValue(v.stats.distanceM / state.elapsedS, units) : '0.0';
  return (
    <View style={[styles.sheet, styles.summary]}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 6 }}>
        <AreaReadout areaM2={area.areaM2} small />
        <Text style={styles.title}>
          {dayPart(session.startedAt)} {VERB[session.activity]}
        </Text>
        <View style={styles.statsRow}>
          <Stat label="Distance" value={distanceValue(v.stats.distanceM, units)} unit={distanceUnit(units)} />
          <Stat label="Duration" value={fmtDuration(state.elapsedS, true)} />
          <Stat label="Avg. speed" value={avg} unit={speedUnit(units)} />
        </View>
        <View style={styles.checkBox}>
          <Chip
            tone={v.status === 'valid' ? 'green' : v.status === 'invalid' ? 'orange' : 'blue'}
            text={`Route check: ${v.status.replace('_', ' ')}`}
          />
          {v.reasons.map((r) => (
            <Text key={r.code} style={styles.reason}>
              • {r.message}
            </Text>
          ))}
          <Text style={styles.reason}>
            Closed loops found: {analysis.loopDetection.loops.length}
            {analysis.eligibleForCapture ? ' · eligible for capture' : ''}
          </Text>
        </View>
        <Text style={styles.note}>Preview only: nothing was submitted. Uploading and territory capture are not connected yet, and the server will re-check this route.</Text>
      </ScrollView>
      <PillButton label="Done" onPress={props.onDone} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  dim: { color: colors.dim, fontFamily: fonts.regular, textAlign: 'center' },
  topBar: { position: 'absolute', top: insets.top, left: 16, zIndex: 5 },
  activityPill: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, borderRadius: 22, backgroundColor: colors.overlay },
  activityText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15 },
  dropdown: { marginTop: 8, borderRadius: 16, backgroundColor: colors.sheet, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  dropdownItem: { paddingHorizontal: 22, paddingVertical: 13 },
  dropdownText: { color: colors.text, fontFamily: fonts.regular, fontSize: 15 },
  gps: { position: 'absolute', top: insets.top + 58, left: 16 },
  topRight: { position: 'absolute', top: insets.top, right: 16 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 0 },
  startRow: { flexDirection: 'row', gap: 10, marginHorizontal: 20, marginBottom: insets.bottom },
  routesBtn: { minHeight: 64, borderRadius: 32, paddingHorizontal: 26 },
  startBtn: { minHeight: 64, borderRadius: 32 },
  recentre: { alignSelf: 'flex-start', marginLeft: 20, marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, height: 48, borderRadius: 24, backgroundColor: colors.overlay },
  recentreText: { color: colors.text, fontFamily: fonts.bold, letterSpacing: 1 },
  messages: { paddingHorizontal: 16, gap: 6, marginBottom: 10 },
  message: { borderRadius: 12, padding: 10 },
  messageText: { fontFamily: fonts.regular, fontSize: 12 },
  sheet: { backgroundColor: colors.sheet, borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 20, paddingTop: 18, paddingBottom: insets.bottom, gap: 14 },
  summary: { maxHeight: '62%' },
  statsRow: { flexDirection: 'row', marginTop: 2 },
  buttonRow: { flexDirection: 'row', gap: 12 },
  pausedBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 42, borderRadius: 21, backgroundColor: colors.orange },
  pausedText: { color: colors.orangeText, fontFamily: fonts.bold, letterSpacing: 1 },
  title: { color: colors.text, fontFamily: fonts.bold, fontSize: 20 },
  note: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  checkBox: { backgroundColor: colors.panel, borderRadius: 18, padding: 14, gap: 8 },
  reason: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 12 },
});

// Re-exported for tests/consumers that want the same quality grading the badge uses.
export { gpsQuality };
