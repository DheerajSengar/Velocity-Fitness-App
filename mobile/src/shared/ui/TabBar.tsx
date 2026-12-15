import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from './components';
import { colors, fonts, insets } from './theme';

export type Tab = 'play' | 'routes' | 'community' | 'settings';

const TABS: ReadonlyArray<{ key: Tab; label: string; icon: IconName }> = [
  { key: 'play', label: 'Play', icon: 'navigation' },
  { key: 'routes', label: 'Routes', icon: 'map' },
  { key: 'community', label: 'Community', icon: 'users' },
  { key: 'settings', label: 'Profile', icon: 'user' },
];

export function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  return (
    <View style={s.bar} accessibilityRole="tablist">
      {TABS.map((t) => {
        const on = t.key === active;
        return (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return;
              onChange(t.key);
            }}
            style={s.tab}
          >
            <Icon name={t.icon} size={21} color={on ? colors.accentLight : colors.dim} />
            <Text style={[s.label, on && { color: colors.accentLight }]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: colors.sheet, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingBottom: insets.navBar },
  tab: { flex: 1, height: 56, alignItems: 'center', justifyContent: 'center', gap: 4 },
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 11 },
});
