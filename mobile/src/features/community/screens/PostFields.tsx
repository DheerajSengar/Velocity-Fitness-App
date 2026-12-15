import { StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, fonts } from '../../../shared/ui/theme';

const MAX_TITLE = 60;
const MAX_CAPTION = 500;

/** The words of a post, when sharing it and when editing it later. */
export function PostFields(props: { title: string; caption: string; onTitle: (t: string) => void; onCaption: (t: string) => void }) {
  return (
    <>
      <View>
        <Text style={s.label}>Title</Text>
        <TextInput value={props.title} onChangeText={props.onTitle} maxLength={MAX_TITLE} placeholder="Give it a name" placeholderTextColor={colors.dim} accessibilityLabel="Title" style={s.input} />
      </View>
      <View>
        <Text style={s.label}>How did it go?</Text>
        <TextInput
          value={props.caption}
          onChangeText={props.onCaption}
          maxLength={MAX_CAPTION}
          multiline
          placeholder="Tell everyone about it (optional)"
          placeholderTextColor={colors.dim}
          accessibilityLabel="Caption"
          style={[s.input, s.caption]}
        />
      </View>
    </>
  );
}

const s = StyleSheet.create({
  label: { color: colors.dim, fontFamily: fonts.medium, fontSize: 13, marginBottom: 8 },
  input: { backgroundColor: colors.panel, borderRadius: 16, color: colors.text, fontFamily: fonts.medium, fontSize: 15, paddingHorizontal: 16, minHeight: 48 },
  caption: { minHeight: 96, paddingTop: 14, textAlignVertical: 'top', fontFamily: fonts.regular },
});
