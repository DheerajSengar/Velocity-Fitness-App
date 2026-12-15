import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRoutes } from '../../routes/useRoutes';
import { distanceUnit, distanceValue, lifetimeStats } from '../profileLogic';
import { useSettings } from '../settings';
import { Avatar, Icon, ScreenShell } from '../../../shared/ui/components';
import { colors, fonts } from '../../../shared/ui/theme';

function fmtTime(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function ProfileStatsScreen({ onBack, onEdit }: { onBack: () => void; onEdit: () => void }) {
  const { settings } = useSettings();
  const { routes, loading } = useRoutes();
  const st = useMemo(() => lifetimeStats(routes), [routes]);
  const u = settings.units;
  const cells: Array<[string, string, string?]> = [
    ['Routes', String(st.routes)],
    ['Walks', String(st.walks)],
    ['Runs', String(st.runs)],
    ['Distance', distanceValue(st.distanceM, u), distanceUnit(u)],
    ['Moving time', fmtTime(st.movingS)],
    ['Loops found', String(st.loops)],
    ['Best loop', Math.round(st.bestLoopM2).toLocaleString('en-US'), 'M²'],
    ['Total loop area', Math.round(st.totalLoopM2).toLocaleString('en-US'), 'M²'],
  ];
  return (
    <ScreenShell title="Profile" onBack={onBack}>
      <View style={{ alignItems: 'center', marginVertical: 14, gap: 12 }}>
        <Avatar name={settings.name} photo={settings.photo} size={80} onPress={onEdit} label="Edit profile" />
        <Text style={s.name}>{settings.name}</Text>
        <Pressable accessibilityRole="button" onPress={onEdit} style={s.editBtn}>
          <Icon name="edit-2" size={14} color={colors.text} />
          <Text style={s.editText}>Edit profile</Text>
        </Pressable>
      </View>
      <View style={s.grid}>
        {cells.map(([label, value, unit]) => (
          <View key={label} style={s.cell}>
            <Text style={s.cellLabel}>{label}</Text>
            <Text style={s.cellValue}>
              {value}
              {unit ? <Text style={s.cellUnit}> {unit}</Text> : null}
            </Text>
          </View>
        ))}
      </View>
      <Text style={s.note}>
        {loading ? 'Loading… ' : ''}Totals come from routes saved on this phone (demo data excluded). Loops are a local estimate, not the territory you hold.
      </Text>
    </ScreenShell>
  );
}

const s = StyleSheet.create({
  name: { color: colors.text, fontFamily: fonts.bold, fontSize: 20, textAlign: 'center' },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, height: 34, borderRadius: 17, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.border },
  editText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { width: '48.5%', backgroundColor: colors.panel, borderRadius: 18, padding: 16 },
  cellLabel: { color: colors.dim, fontFamily: fonts.medium, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase' },
  cellValue: { color: colors.text, fontFamily: fonts.bold, fontSize: 19, marginTop: 4, fontVariant: ['tabular-nums'] },
  cellUnit: { fontSize: 11, fontFamily: fonts.bold },
  note: { color: colors.dim, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, marginTop: 16 },
});