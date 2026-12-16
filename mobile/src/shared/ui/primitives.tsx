import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { ScalePressable } from './animations';
import { startHoldTicks, success, type HapticKind } from './haptics';
import type { TickStrength } from './holdTicks';
import { colors, fonts } from './theme';

/* ---------- drawn icons (no icon font dependency) ---------- */

export function PauseIcon({ color = colors.text, size = 14 }: { color?: string; size?: number }) {
  const bar = { width: size * 0.3, height: size, backgroundColor: color, borderRadius: 1 };
  return (
    <View style={{ flexDirection: 'row', gap: size * 0.25 }}>
      <View style={bar} />
      <View style={bar} />
    </View>
  );
}

export function PlayIcon({ color = colors.text, size = 14 }: { color?: string; size?: number }) {
  return (
    <View
      style={{
        width: 0,
        height: 0,
        borderTopWidth: size / 2,
        borderBottomWidth: size / 2,
        borderLeftWidth: size * 0.85,
        borderTopColor: 'transparent',
        borderBottomColor: 'transparent',
        borderLeftColor: color,
      }}
    />
  );
}

export function TargetIcon({ color = colors.text, size = 18 }: { color?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color }} />
      <View style={{ width: size * 0.32, height: size * 0.32, borderRadius: size, backgroundColor: color }} />
    </View>
  );
}

export function Chevron({ direction = 'down', color = colors.text, size = 7 }: { direction?: 'down' | 'left' | 'up'; color?: string; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRightWidth: 2,
        borderBottomWidth: 2,
        borderColor: color,
        transform: [{ rotate: direction === 'down' ? '45deg' : direction === 'up' ? '225deg' : '135deg' }, { translateY: direction === 'down' ? -1 : direction === 'up' ? 2 : 0 }],
      }}
    />
  );
}

/* ---------- controls ---------- */

export function RoundButton({ children, onPress, label, haptic = 'selection' }: { children: ReactNode; onPress: () => void; label: string; haptic?: HapticKind }) {
  return (
    <ScalePressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} haptic={haptic} scaleTo={0.92} style={s.round}>
      {children}
    </ScalePressable>
  );
}

type PillTone = 'accent' | 'muted' | 'ghost' | 'danger';

export function PillButton(props: { label: string; onPress: () => void; tone?: PillTone; icon?: ReactNode; style?: ViewStyle; flex?: boolean; disabled?: boolean; haptic?: TickStrength }) {
  // Only buttons that ask for it vibrate: Start, Pause and the hold-to-finish buttons.
  const tone = props.tone ?? 'accent';
  const bg = tone === 'accent' ? colors.accent : tone === 'muted' ? colors.muted : tone === 'danger' ? colors.danger : 'transparent';
  const fg = tone === 'accent' ? colors.accentText : tone === 'danger' ? colors.accentText : colors.mutedText;
  return (
    <ScalePressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      haptic={props.haptic}
      onPress={props.onPress}
      scaleTo={0.97}
      containerStyle={props.flex ? { flex: 1 } : undefined}
      style={[
        s.pill,
        { backgroundColor: bg },
        tone === 'ghost' && { borderWidth: 1, borderColor: colors.border },
        props.disabled && { opacity: 0.45 },
        props.style,
      ]}
    >
      {props.icon}
      <Text style={[s.pillText, { color: fg }]} numberOfLines={1} adjustsFontSizeToFit>
        {props.label}
      </Text>
    </ScalePressable>
  );
}

/**
 * Must be held down to complete, so a finished ride can't be ended by a stray tap. Vibrates with growing strength
 * while held and once more, distinctly, when it completes.
 */
export function HoldButton(props: { label: string; onComplete: () => void; durationMs?: number; flex?: boolean }) {
  const progress = useRef(new Animated.Value(0)).current;
  const width = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const stopTicks = useRef<(() => void) | null>(null);
  const endTicks = () => {
    stopTicks.current?.();
    stopTicks.current = null;
  };
  // The button can disappear mid-hold (the screen changed): never leave the phone vibrating.
  useEffect(() => endTicks, []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Press and hold to finish"
      onPressIn={() => {
        const duration = props.durationMs ?? 1200;
        endTicks();
        stopTicks.current = startHoldTicks(duration);
        Animated.timing(progress, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: false }).start(({ finished }) => {
          if (!finished) return;
          endTicks();
          success();
          props.onComplete();
        });
      }}
      onPressOut={() => {
        endTicks();
        progress.stopAnimation();
        Animated.timing(progress, { toValue: 0, duration: 180, useNativeDriver: false }).start();
      }}
      style={[s.pill, s.hold, props.flex && { flex: 1 }]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { width, backgroundColor: colors.accentSoft }]} />
      <Text style={[s.pillText, { color: colors.mutedText }]} numberOfLines={1} adjustsFontSizeToFit>
        {props.label}
      </Text>
    </Pressable>
  );
}

export function Chip({ text, tone, icon }: { text: string; tone: 'blue' | 'orange' | 'green' | 'dark'; icon?: ReactNode }) {
  const palette = {
    blue: [colors.blueChip, colors.blueText],
    orange: ['#5A3A12', colors.orange],
    green: [colors.accentDeep, colors.accentLight],
    dark: [colors.panel, colors.mutedText],
  }[tone];
  return (
    <View style={[s.chip, { backgroundColor: palette[0] }]}>
      {icon}
      <Text style={[s.chipText, { color: palette[1] }]}>{text}</Text>
    </View>
  );
}

export function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <View style={s.stat}>
      <Text style={s.statLabel}>{label}</Text>
      <Text style={s.statValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
        {unit ? <Text style={s.statUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

export function AreaReadout({ areaM2, small }: { areaM2: number; small?: boolean }) {
  const text = Math.round(areaM2).toLocaleString('en-US');
  return (
    <View style={s.area}>
      <Text style={[s.areaValue, small && { fontSize: 44 }]}>{text}</Text>
      <Text style={s.areaUnit}>M²</Text>
    </View>
  );
}

const s = StyleSheet.create({
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.overlay, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7, transform: [{ scale: 0.98 }] },
  pill: { minHeight: 56, borderRadius: 28, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, overflow: 'hidden' },
  pillText: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 15, letterSpacing: 1.2, textTransform: 'uppercase' },
  hold: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, alignSelf: 'center' },
  chipText: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  stat: { flex: 1, alignItems: 'center' },
  statLabel: { fontFamily: fonts.regular, fontSize: 12, color: colors.dim, letterSpacing: 1, textTransform: 'uppercase' },
  statValue: { fontFamily: fonts.bold, fontSize: 26, color: colors.text, marginTop: 4 },
  statUnit: { fontSize: 13, fontFamily: fonts.bold },
  area: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' },
  areaValue: { fontFamily: fonts.bold, fontSize: 64, color: colors.text, includeFontPadding: false },
  areaUnit: { fontFamily: fonts.bold, fontSize: 14, color: colors.text, marginTop: 14, marginLeft: 4 },
});
