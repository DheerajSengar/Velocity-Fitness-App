import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import { useSettings } from '../../profile/settings';
import type { Post, PostComment } from '../api';
import { timeAgo } from '../format';
import { messageOf, socialApi } from '../runtime';
import { usePolling } from '../usePolling';
import { WriteGuard } from '../writeGuard';
import { ActionSheet, type SheetAction } from '../../../shared/ui/ActionSheet';
import { Avatar, Icon } from '../../../shared/ui/components';
import { colors, fonts, insets } from '../../../shared/ui/theme';
import { PostCard } from './PostCard';

const MAX_COMMENT = 500;
const LIVE_MS = 6_000;
/** The server returns at most this many, so a full list does not tell the total. */
const MAX_LISTED = 200;

interface Props {
  readonly post: Post;
  /** Opened with the Comment button: the keyboard comes up at once. */
  readonly startTyping: boolean;
  /** A like, edit or delete that failed. */
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onLike: (post: Post) => void;
  readonly onCommentCount: (id: string, count: number) => void;
  readonly onMenu: (post: Post) => void;
}

/** One activity with its comments. Drawn over the feed so the feed keeps its scroll position. */
export function PostScreen({ post, startTyping, error: postError, onBack, onLike, onMenu, onCommentCount }: Props) {
  const units = useSettings().settings.units;
  const [comments, setComments] = useState<PostComment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [menuFor, setMenuFor] = useState<PostComment | null>(null);
  const [editing, setEditing] = useState<PostComment | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const input = useRef<TextInputInstance>(null);
  const [guard] = useState(() => new WriteGuard());
  const now = Date.now();

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (editing) stopEditing();
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, editing]);

  const load = useCallback(async () => {
    setError(null);
    try {
      setComments(await socialApi.comments(post.id));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [post.id]);
  useEffect(() => {
    void load();
  }, [load]);

  // Other players' comments appear by themselves.
  usePolling(async () => {
    const mayApply = guard.begin();
    if (!mayApply) return;
    const next = await socialApi.comments(post.id);
    if (!mayApply()) return;
    setComments(next);
    setError(null);
    if (next.length < MAX_LISTED && next.length !== post.commentCount) onCommentCount(post.id, next.length);
  }, LIVE_MS);

  const edit = (c: PostComment) => {
    setEditing(c);
    setDraft(c.text);
    setTimeout(() => input.current?.focus(), 100);
  };
  const stopEditing = () => {
    setEditing(null);
    setDraft('');
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      if (editing) {
        const c = await guard.track(socialApi.editComment(post.id, editing.id, text));
        setComments((l) => l?.map((x) => (x.id === c.id ? c : x)) ?? null);
        stopEditing();
        return;
      }
      const c = await guard.track(socialApi.addComment(post.id, text));
      setComments((l) => [...(l ?? []), c]);
      setDraft('');
      onCommentCount(post.id, post.commentCount + 1);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSending(false);
    }
  };

  const deleteComment = async (c: PostComment) => {
    try {
      await guard.track(socialApi.deleteComment(post.id, c.id));
      if (editing?.id === c.id) stopEditing();
      setComments((l) => l?.filter((x) => x.id !== c.id) ?? null);
      onCommentCount(post.id, Math.max(0, post.commentCount - 1));
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const confirmDelete = (c: PostComment) =>
    Alert.alert('Delete comment?', c.mine ? undefined : `${c.user.name}’s comment is removed from your post for everyone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void deleteComment(c) },
    ]);
  const menuActions = (c: PostComment): SheetAction[] => [
    ...(c.mine ? [{ icon: 'edit-2', label: 'Edit comment', onPress: () => edit(c) } as const] : []),
    { icon: 'trash-2', label: 'Delete comment', danger: true, onPress: () => confirmDelete(c) },
  ];

  const canSend = draft.trim() !== '' && draft.trim() !== editing?.text && !sending;
  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <View style={s.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={s.headerBtn} hitSlop={8}>
          <Icon name="chevron-left" size={24} />
        </Pressable>
        <Text style={s.headerText}>Activity</Text>
        <View style={s.headerBtn} />
      </View>

      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {postError && <Text style={[s.note, s.postError]}>{postError}</Text>}
        <PostCard post={post} units={units} now={now} onLike={onLike} onMenu={onMenu} onComment={() => input.current?.focus()} />
        <View style={s.comments}>
          {comments?.map((c) => (
            <View key={c.id} style={s.comment}>
              <Avatar name={c.user.name} photo={socialApi.photoUrl(c.user)} size={32} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.commentMeta}>
                  <Text style={s.commentName}>{c.user.name}</Text>
                  {c.user.isDemo ? ' · Demo' : ''} · {timeAgo(c.createdAt, now)}{c.edited ? ' · Edited' : ''}
                </Text>
                <Text style={s.commentText}>{c.text}</Text>
              </View>
              {(c.mine || post.mine) && (
                <Pressable accessibilityRole="button" accessibilityLabel={c.mine ? 'Edit or delete comment' : 'Delete comment'} onPress={() => setMenuFor(c)} hitSlop={12} style={({ pressed }) => [s.commentMenu, pressed && { opacity: 0.6 }]}>
                  <Icon name="more-horizontal" size={17} color={colors.dim} />
                </Pressable>
              )}
            </View>
          ))}
          {comments?.length === 0 && <Text style={s.note}>No comments yet. Be the first to say something.</Text>}
          {comments === null && !error && <ActivityIndicator color={colors.accentLight} />}
          {error && (
            <Pressable accessibilityRole="button" onPress={() => void load()}>
              <Text style={[s.note, { color: colors.orange }]}>
                {error}
                {comments === null ? ' Tap to retry.' : ''}
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>

      {editing && (
        <View style={s.editing}>
          <Icon name="edit-2" size={13} color={colors.accentLight} />
          <Text style={s.editingText}>Editing your comment</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel editing" onPress={stopEditing} hitSlop={12}>
            <Icon name="x" size={17} color={colors.mutedText} />
          </Pressable>
        </View>
      )}
      <View style={s.composer}>
        <TextInput
          ref={input}
          autoFocus={startTyping}
          value={draft}
          onChangeText={setDraft}
          maxLength={MAX_COMMENT}
          multiline
          placeholder="Add a comment"
          placeholderTextColor={colors.dim}
          accessibilityLabel="Add a comment"
          style={s.input}
        />
        <Pressable accessibilityRole="button" accessibilityLabel={editing ? 'Save comment' : 'Send comment'} disabled={!canSend} onPress={() => void send()} style={[s.send, !canSend && { opacity: 0.4 }]}>
          {sending ? <ActivityIndicator color={colors.accentText} size="small" /> : <Icon name={editing ? 'check' : 'arrow-up'} size={20} color={colors.accentText} />}
        </Pressable>
      </View>
      <ActionSheet visible={menuFor !== null} title={menuFor?.mine ? 'Your comment' : 'Comment'} actions={menuFor ? menuActions(menuFor) : []} onClose={() => setMenuFor(null)} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg, paddingTop: insets.top },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerText: { color: colors.text, fontFamily: fonts.semibold, fontSize: 16 },
  content: { paddingTop: 6, paddingBottom: 20 },
  comments: { paddingHorizontal: 20, paddingTop: 20, gap: 16 },
  comment: { flexDirection: 'row', gap: 10 },
  commentMeta: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12 },
  commentName: { color: colors.text, fontFamily: fonts.semibold, fontSize: 13 },
  commentText: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  note: { color: colors.dim, fontFamily: fonts.regular, fontSize: 13, textAlign: 'center' },
  commentMenu: { width: 28, height: 24, alignItems: 'center', justifyContent: 'center' },
  postError: { color: colors.orange, marginHorizontal: 20, marginBottom: 10 },
  editing: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, height: 38, backgroundColor: colors.panel },
  editingText: { flex: 1, color: colors.mutedText, fontFamily: fonts.medium, fontSize: 13 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.sheet },
  input: { flex: 1, minHeight: 42, maxHeight: 110, borderRadius: 21, backgroundColor: colors.panel, color: colors.text, fontFamily: fonts.regular, fontSize: 14, paddingHorizontal: 16, paddingVertical: 10 },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
});
