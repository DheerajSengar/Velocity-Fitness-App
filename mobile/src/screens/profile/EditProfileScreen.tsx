import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_NAME_LENGTH, sanitizeName } from '../../profile/profileLogic';
import { useSettings } from '../../profile/settings';
import { Avatar, ScreenShell } from '../../ui/components';
import { PillButton } from '../../ui/primitives';
import { colors, fonts } from '../../ui/theme';

export function EditProfileScreen({ onBack }: { onBack: () => void }) {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState(settings.name);
  const [saving, setSaving] = useState(false);
  const clean = sanitizeName(draft);
  const changed = clean !== settings.name;

  const save = async () => {
    setSaving(true);
    try {
      await update({ name: clean });
      onBack();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenShell title="Edit profile" onBack={onBack}>
      <View style={{ alignItems: 'center', marginVertical: 16 }}>
        <Avatar name={clean} size={80} />
        <Text style={s.hint}>Your avatar uses your initials. Photo upload is not available yet.</Text>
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
        {draft.length}/{MAX_NAME_LENGTH} · shown only on this phone
      </Text>
      <PillButton label={saving ? 'Saving…' : 'Save'} onPress={() => changed && !saving && void save()} style={{ marginTop: 22, opacity: changed ? 1 : 0.45 }} />
      <Pressable accessibilityRole="button" onPress={onBack} style={{ alignItems: 'center', marginTop: 16 }}>
        <Text style={s.cancel}>CANCEL</Text>
      </Pressable>
    </ScreenShell>
  );
}

const s = StyleSheet.create({
  hint: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, marginTop: 10, textAlign: 'center' },
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8 },
  input: { backgroundColor: colors.panel, borderRadius: 16, borderWidth: 1, borderColor: colors.border, color: colors.text, fontFamily: fonts.medium, fontSize: 15, paddingHorizontal: 16, height: 48 },
  counter: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12, marginTop: 8 },
  cancel: { color: colors.mutedText, fontFamily: fonts.semibold, fontSize: 13, letterSpacing: 1.2 },
});