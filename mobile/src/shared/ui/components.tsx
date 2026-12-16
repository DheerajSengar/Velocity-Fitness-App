import { useEffect, type ReactNode } from 'react';
import { BackHandler, Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { avatarColor, initials } from '../../features/profile/profileLogic';
import { FadeInView, ScalePressable } from './animations';
import { selection } from './haptics';
import { colors, fonts, insets } from './theme';

export type IconName = keyof typeof Feather.glyphMap;

export function Icon({ name, size = 22, color = colors.text }: { name: IconName; size?: number; color?: string }) {
  return <Feather name={name} size={size} color={color} />;
}

/** Round avatar: the person's photo, or their initials on a colour chosen from their name (also while a photo loads or fails). */
export function Avatar({ name, photo, size = 44, onPress, label = 'Open profile and settings' }: { name: string; photo?: string | null; size?: number; onPress?: () => void; label?: string }) {
  const body = (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(name), alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', overflow: 'hidden' }}>
      <Text style={{ color: '#FFFFFF', fontFamily: fonts.bold, fontSize: size * 0.38 }}>{initials(name)}</Text>
      {photo && <Image key={photo} source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors />}
    </View>
  );
  if (!onPress) return body;
  return (
    <ScalePressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} haptic="selection" scaleTo={0.94}>
      {body}
    </ScalePressable>
  );
}

/** Full-screen page with a "‹ TITLE" header like the reference. Hardware back goes to `onBack`. */
export function ScreenShell({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);
  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={() => {
          selection();
          onBack();
        }}
        style={({ pressed }) => [s.header, pressed && { opacity: 0.7 }]}
        hitSlop={8}
      >
        <Icon name="chevron-left" size={22} />
        <Text style={s.headerText}>{title}</Text>
      </Pressable>
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <FadeInView duration={220} offsetY={8}>
          {children}
        </FadeInView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Two- or three-way selector. */
export function Segmented<T extends string>({ options, value, onChange }: { options: ReadonlyArray<{ key: T; label: string }>; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.segmented}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) selection();
              onChange(o.key);
            }}
            style={[s.segment, active && { backgroundColor: colors.accent }]}
          >
            <Text style={[s.segmentText, active && { color: colors.accentText }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: insets.top },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, height: 44 },
  headerText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 14, letterSpacing: 1.4, textTransform: 'uppercase' },
  content: { paddingHorizontal: 22, paddingTop: 14, paddingBottom: insets.bottom + 24 },
  segmented: { flexDirection: 'row', backgroundColor: colors.panel, borderRadius: 14, padding: 3, alignSelf: 'flex-start' },
  segment: { paddingHorizontal: 18, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  segmentText: { color: colors.mutedText, fontFamily: fonts.semibold, fontSize: 13 },
});