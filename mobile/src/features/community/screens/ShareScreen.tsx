import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { smoothRing } from '@fitness/geo-engine';
import { isDemoId } from '../../demo/demoData';
import { distanceUnit, distanceValue, playerColor } from '../../profile/profileLogic';
import { useSettings } from '../../profile/settings';
import type { RouteSummary } from '../../routes/routeSummary';
import { useRoutes } from '../../routes/useRoutes';
import { ACTIVITY_NOUN, dayPart, fmtArea, fmtDuration, timeAgo } from '../format';
import { messageOf, socialApi } from '../runtime';
import { getTrackingService } from '../../tracking/runtime';
import { ScreenShell } from '../../../shared/ui/components';
import { error as errorHaptic, selection, success } from '../../../shared/ui/haptics';
import { Chip, PillButton, Stat } from '../../../shared/ui/primitives';
import { colors, fonts } from '../../../shared/ui/theme';
import { PostFields } from './PostFields';
import { RouteImage } from './RouteImage';

/** Publishes a finished recording. Without a `sessionId` the user first picks one of their routes. */
export function ShareScreen({ sessionId, onBack, onShared }: { sessionId: string | null; onBack: () => void; onShared: () => void }) {
  const { routes, loading, error } = useRoutes();
  const units = useSettings().settings.units;
  const [picked, setPicked] = useState(sessionId);
  // Sample routes are invented, so they cannot be posted as real activity or claim land.
  const real = routes.filter((r) => !isDemoId(r.id));
  const route = real.find((r) => r.id === picked);

  if (route) return <ShareForm route={route} onBack={sessionId ? onBack : () => setPicked(null)} onShared={onShared} />;
  return (
    <ScreenShell title="Share an activity" onBack={onBack}>
      <View style={{ gap: 8 }}>
        {real.map((r) => (
          <Pressable key={r.id} accessibilityRole="button" onPress={() => setPicked(r.id)} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle}>{dayPart(r.startedAt)} {ACTIVITY_NOUN[r.activity]}</Text>
              <Text style={s.rowMeta}>
                {timeAgo(r.startedAt, Date.now())} · {distanceValue(r.distanceM, units)} {distanceUnit(units).toLowerCase()} · {fmtDuration(r.durationS)}
              </Text>
            </View>
            {r.eligible && <Chip tone="green" text="Can claim" />}
          </Pressable>
        ))}
        {error ? (
          <Text style={[s.note, { color: colors.danger }]}>{error}</Text>
        ) : loading ? (
          <Text style={s.note}>Loading your routes…</Text>
        ) : (
          real.length === 0 && <Text style={s.note}>No finished routes yet. Record a walk or run from the Play tab, then share it here.</Text>
        )}
      </View>
    </ScreenShell>
  );
}

function ShareForm({ route, onBack, onShared }: { route: RouteSummary; onBack: () => void; onShared: () => void }) {
  const { settings } = useSettings();
  const [title, setTitle] = useState(`${dayPart(route.startedAt)} ${ACTIVITY_NOUN[route.activity]}`);
  const [caption, setCaption] = useState('');
  const [hideEnds, setHideEnds] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [already, setAlready] = useState(false);
  const area = fmtArea(route.areaM2);

  const share = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const points = await (await getTrackingService()).getPoints(route.id);
      const { created } = await socialApi.share({
        sessionId: route.id,
        activity: route.activity,
        title: title.trim(),
        caption: caption.trim(),
        movingS: route.durationS,
        hideEnds,
        startedAt: route.startedAt,
        points,
      });
      if (created) {
        success();
        onShared();
        return;
      }
      setAlready(true);
      setMessage('You already shared this activity. To change it, open your post in Community and tap the three dots.');
    } catch (e) {
      errorHaptic();
      setMessage(messageOf(e));
    }
    setBusy(false);
  };

  return (
    <ScreenShell title="Share activity" onBack={onBack}>
      <View style={{ gap: 18 }}>
        <RouteImage
          line={route.line}
          rings={route.eligible ? route.loops.map((l) => smoothRing(l.ring)) : []}
          color={playerColor(settings.name, true)}
          height={200}
          sideInset={22}
          emptyText="No route to show"
        />
        <View style={{ flexDirection: 'row' }}>
          <Stat label="Distance" value={distanceValue(route.distanceM, settings.units)} unit={distanceUnit(settings.units)} />
          <Stat label="Time" value={fmtDuration(route.durationS)} />
          <Stat label="Loop area" value={area.value} unit={area.unit} />
        </View>
        <PostFields title={title} caption={caption} onTitle={setTitle} onCaption={setCaption} />
        <View style={s.privacy}>
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>Hide start and finish</Text>
            <Text style={s.rowMeta}>
              {route.loops.length > 0 ? 'Shows only the outline of your loop, without where you started.' : 'Leaves out everything within 100 m of where you started and finished.'}
            </Text>
          </View>
          <Switch
            accessibilityLabel="Hide start and finish"
            value={hideEnds}
            onValueChange={(v) => {
              selection();
              setHideEnds(v);
            }}
            trackColor={{ false: colors.muted, true: colors.accent }}
            thumbColor="#FFFFFF"
          />
        </View>
        {message && <Text style={[s.note, { color: colors.orange }]}>{message}</Text>}
        {already ? (
          <PillButton label="Open community" onPress={onShared} />
        ) : (
          <PillButton label={busy ? 'Sharing…' : route.eligible ? 'Share and claim' : 'Share'} disabled={busy || title.trim() === ''} onPress={() => void share()} />
        )}
        <Text style={s.note}>
          Everyone using the app can see your name, this post{route.eligible ? ' and the territory you claim' : ''}. Your GPS points are sent to the server so it can check the route. You can edit or delete the post at any time.
        </Text>
      </View>
    </ScreenShell>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 16, backgroundColor: colors.panel },
  rowTitle: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15 },
  rowMeta: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, marginTop: 3 },
  note: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
  privacy: { flexDirection: 'row', alignItems: 'center', gap: 14 },
});
