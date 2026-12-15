import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_NAME_LENGTH, sanitizeName } from '../profileLogic';
import { pickProfilePhoto } from '../photoPicker';
import { useSettings } from '../settings';
import { socialApi } from '../../community/runtime';
import { ActionSheet, type SheetAction } from '../../../shared/ui/ActionSheet';
import { Avatar, Icon, ScreenShell } from '../../../shared/ui/components';
import { PillButton } from '../../../shared/ui/primitives';
import { colors, fonts } from '../../../shared/ui/theme';

export function EditProfileScreen({ onBack }: { onBack: () => void }) {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState(settings.name);
  const [menu, setMenu] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const clean = sanitizeName(draft);
  const changed = clean !== settings.name;
  const { photo } = settings;

  // The photo is saved as soon as it is chosen; only the name waits for Save.
  const changePhoto = async (choose: () => Promise<string | null | undefined>, done: string) => {
    if (photoBusy) return;
    setPhotoBusy(true);
    setNote(null);
    try {
      const next = await choose();
      if (next === undefined) return;
      await update({ photo: next });
      const sent = await socialApi.syncProfile().catch(() => false);
      setNote({ text: sent ? done : 'Saved on this phone. Other players will see it once you are back online.' });
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : 'Could not open that photo. Try another one.', bad: true });
    } finally {
      setPhotoBusy(false);
    }
  };
  const openMenu = () => {
    setMenu(true);
  };
  const menuActions: SheetAction[] = [
    { icon: 'image', label: photo ? 'Choose a new photo from gallery' : 'Upload from gallery', onPress: () => void changePhoto(async () => (await pickProfilePhoto()) ?? undefined, 'Photo updated.') },
    ...(photo ? [{ icon: 'trash-2', label: 'Remove photo', danger: true, onPress: () => void changePhoto(async () => null, 'Photo removed.') } as const] : []),
  ];

  const save = async () => {
    setSaving(true);
    try {
      await update({ name: clean });
      // Offline is fine: whatever is still unsent goes out with the next request to the server.
      socialApi.syncProfile().catch(() => undefined);
      onBack();
    } catch {
      setNote({ text: 'Could not save your name. Please try again.', bad: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenShell title="Edit profile" onBack={onBack}>
      <View style={{ alignItems: 'center', marginVertical: 16 }}>
        <View>
          <Avatar name={clean} photo={photo} size={112} onPress={openMenu} label={photo ? 'Change photo' : 'Add photo'} />
          <View pointerEvents="none" style={s.badge}>
            {photoBusy ? <ActivityIndicator size="small" color={colors.accentText} /> : <Icon name="camera" size={16} color={colors.accentText} />}
          </View>
        </View>
        <Pressable accessibilityRole="button" disabled={photoBusy} onPress={openMenu} hitSlop={10} style={({ pressed }) => pressed && { opacity: 0.6 }}>
          <Text style={s.photoText}>{photoBusy ? 'Updating photo…' : photo ? 'Change photo' : 'Add photo'}</Text>
        </Pressable>
        <Text style={[s.hint, note?.bad && { color: colors.danger }]}>{note?.text ?? 'Everyone in the Community tab can see your photo.'}</Text>
      </View>
      <Text style={s.label}>Display name</Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        maxLength={MAX_NAME_LENGTH}
        placeholder="Player"
        placeholderTextColor={colors.dim}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => changed && void save()}
        style={s.input}
        accessibilityLabel="Display name"
      />
      <Text style={s.counter}>
        {draft.length}/{MAX_NAME_LENGTH} · shown on posts you share
      </Text>
      <PillButton label={saving ? 'Saving…' : 'Save name'} disabled={!changed || saving} onPress={() => void save()} style={{ marginTop: 22 }} />
      <Pressable accessibilityRole="button" onPress={onBack} style={{ alignItems: 'center', marginTop: 16 }}>
        <Text style={s.cancel}>{changed ? 'CANCEL' : 'DONE'}</Text>
      </Pressable>
      <ActionSheet visible={menu} title="Profile photo" actions={menuActions} onClose={() => setMenu(false)} />
    </ScreenShell>
  );
}

const s = StyleSheet.create({
  badge: { position: 'absolute', right: 0, bottom: 0, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent, borderWidth: 3, borderColor: colors.bg },
  photoText: { color: colors.accentLight, fontFamily: fonts.semibold, fontSize: 14, marginTop: 14 },
  hint: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, marginTop: 10, textAlign: 'center' },
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8 },
  input: { backgroundColor: colors.panel, borderRadius: 16, borderWidth: 1, borderColor: colors.border, color: colors.text, fontFamily: fonts.medium, fontSize: 15, paddingHorizontal: 16, height: 48 },
  counter: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, marginTop: 8 },
  cancel: { color: colors.mutedText, fontFamily: fonts.semibold, fontSize: 13, letterSpacing: 1.2 },
});