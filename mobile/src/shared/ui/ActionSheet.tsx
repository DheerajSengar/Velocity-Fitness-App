import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { AnimatedSlideSheet } from './animations';
import { Icon, type IconName } from './components';
import { selection, warning } from './haptics';
import { colors, fonts, insets } from './theme';

export interface SheetAction {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly danger?: boolean;
}

/** Menu that comes up from the bottom. Closes when an action is chosen, on Back, and on a tap outside it. */
export function ActionSheet({ visible, title, actions, onClose }: { visible: boolean; title: string; actions: readonly SheetAction[]; onClose: () => void }) {
  const choose = (a: SheetAction) => {
    if (a.danger) warning();
    else selection();
    onClose();
    // iOS cannot show the gallery or an alert while this menu is still closing.
    if (Platform.OS === 'ios') setTimeout(a.onPress, 400);
    else a.onPress();
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={s.root}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close menu" onPress={onClose} style={[StyleSheet.absoluteFill, s.backdrop]} />
        <AnimatedSlideSheet visible={visible} style={s.sheet}>
          <View style={s.grip} />
          <Text style={s.title}>{title}</Text>
          {actions.map((a) => (
            <Pressable key={a.label} accessibilityRole="button" onPress={() => choose(a)} style={({ pressed }) => [s.row, pressed && s.pressed]}>
              <Icon name={a.icon} size={20} color={a.danger ? colors.danger : colors.text} />
              <Text style={[s.label, a.danger && { color: colors.danger }]}>{a.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => { selection(); onClose(); }} style={({ pressed }) => [s.cancel, pressed && { opacity: 0.7 }]}>
            <Text style={s.cancelText}>Cancel</Text>
          </Pressable>
        </AnimatedSlideSheet>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { backgroundColor: colors.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderTopWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom },
  grip: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.muted },
  title: { color: colors.dim, fontFamily: fonts.medium, fontSize: 13, textAlign: 'center', marginTop: 14, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 56, paddingHorizontal: 12, borderRadius: 16 },
  pressed: { backgroundColor: colors.panel },
  label: { flex: 1, color: colors.text, fontFamily: fonts.medium, fontSize: 16 },
  cancel: { marginTop: 8, height: 52, borderRadius: 26, backgroundColor: colors.panel, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15 },
});
