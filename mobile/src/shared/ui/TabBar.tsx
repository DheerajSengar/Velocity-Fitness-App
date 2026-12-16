import { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from './components';
import { selection } from './haptics';
import { colors, fonts, insets } from './theme';

export type Tab = 'play' | 'routes' | 'community' | 'settings';

const TABS: ReadonlyArray<{ key: Tab; label: string; icon: IconName }> = [
  { key: 'play', label: 'Play', icon: 'navigation' },
  { key: 'routes', label: 'Routes', icon: 'map' },
  { key: 'community', label: 'Community', icon: 'users' },
  { key: 'settings', label: 'Profile', icon: 'user' },
];

function TabItem({ label, icon, active, onPress }: { label: string; icon: IconName; active: boolean; onPress: () => void }) {
  const scale = useRef(new Animated.Value(active ? 1 : 0.94)).current;
  const pillOpacity = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, { toValue: active ? 1.06 : 1, useNativeDriver: true, speed: 24, bounciness: 6 }),
      Animated.timing(pillOpacity, { toValue: active ? 1 : 0, duration: 180, useNativeDriver: true }),
    ]).start();
  }, [active, scale, pillOpacity]);

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={() => {
        if (active) return;
        selection();
        onPress();
      }}
      style={s.tab}
    >
      <Animated.View style={[s.indicator, { opacity: pillOpacity }]} />
      <Animated.View style={{ transform: [{ scale }] }}>
        <Icon name={icon} size={21} color={active ? colors.accentLight : colors.dim} />
      </Animated.View>
      <Text style={[s.label, active && { color: colors.accentLight }]}>{label}</Text>
    </Pressable>
  );
}

export function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  return (
    <View style={s.bar} accessibilityRole="tablist">
      {TABS.map((t) => (
        <TabItem key={t.key} label={t.label} icon={t.icon} active={t.key === active} onPress={() => onChange(t.key)} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: colors.sheet, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingBottom: insets.navBar },
  tab: { flex: 1, height: 56, alignItems: 'center', justifyContent: 'center', gap: 4 },
  indicator: { position: 'absolute', top: 0, width: 28, height: 2.5, borderRadius: 2, backgroundColor: colors.accent },
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 11 },
});
