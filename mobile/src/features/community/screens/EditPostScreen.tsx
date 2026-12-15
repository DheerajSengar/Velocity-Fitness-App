import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Post } from '../api';
import { messageOf } from '../runtime';
import { ScreenShell } from '../../../shared/ui/components';
import { PillButton } from '../../../shared/ui/primitives';
import { colors, fonts } from '../../../shared/ui/theme';
import { PostFields } from './PostFields';

/** Changes the words of a post already shared. Drawn over the feed. `onSave` closes it, or throws to keep it open. */
export function EditPostScreen({ post, onBack, onSave }: { post: Post; onBack: () => void; onSave: (change: { title: string; caption: string }) => Promise<void> }) {
  const [title, setTitle] = useState(post.title);
  const [caption, setCaption] = useState(post.caption);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = title.trim() !== post.title || caption.trim() !== post.caption;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave({ title: title.trim(), caption: caption.trim() });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <ScreenShell title="Edit post" onBack={onBack}>
        <View style={{ gap: 18 }}>
          <PostFields title={title} caption={caption} onTitle={setTitle} onCaption={setCaption} />
          {error && <Text style={[s.note, { color: colors.orange }]}>{error}</Text>}
          <PillButton label={busy ? 'Saving…' : 'Save changes'} disabled={busy || !changed || title.trim() === ''} onPress={() => void save()} />
          <Text style={s.note}>The route, distance and territory were checked when you shared, so they stay the same.</Text>
        </View>
      </ScreenShell>
    </View>
  );
}

const s = StyleSheet.create({
  note: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
});
