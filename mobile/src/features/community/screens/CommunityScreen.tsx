import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Pressable, RefreshControl, StyleSheet, Text, View, type FlatListInstance } from 'react-native';
import { useSettings } from '../../profile/settings';
import { SocialError, type Post } from '../api';
import { LikeSync } from '../likeSync';
import { mergeFeed } from '../liveFeed';
import { messageOf, socialApi } from '../runtime';
import { usePolling } from '../usePolling';
import { WriteGuard } from '../writeGuard';
import { ActionSheet } from '../../../shared/ui/ActionSheet';
import { FadeInView, ScalePressable } from '../../../shared/ui/animations';
import { Icon, Segmented } from '../../../shared/ui/components';
import { selection } from '../../../shared/ui/haptics';
import { PillButton } from '../../../shared/ui/primitives';
import { colors, fonts, insets } from '../../../shared/ui/theme';
import { EditPostScreen } from './EditPostScreen';
import { PostCard } from './PostCard';
import { PostScreen } from './PostScreen';

type Scope = 'all' | 'mine';

/** How often likes, comments and new posts from other players are picked up while the tab is open. */
const LIVE_MS = 8_000;
const GONE = 'This post was deleted.';

const likes = new LikeSync((id, liked) => socialApi.setLike(id, liked));

/** Everyone's shared activities, newest first. */
export function CommunityScreen({ onBack, onShare }: { onBack: () => void; onShare: () => void }) {
  const units = useSettings().settings.units;
  const [scope, setScope] = useState<Scope>('all');
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openPostId, setOpenPostId] = useState<{ id: string; typing: boolean } | null>(null);
  const openId = openPostId?.id;
  const [menuId, setMenuId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  /** New posts waiting above, while the user is reading further down. */
  const [fresh, setFresh] = useState(0);
  const list = useRef<FlatListInstance>(null);
  const scrolled = useRef(false);
  const [guard] = useState(() => new WriteGuard());
  const [now, setNow] = useState(() => Date.now());
  // Replies for a list the user has already left must not overwrite the one they are looking at.
  const request = useRef(0);
  const latest = useRef(posts);
  useEffect(() => {
    latest.current = posts;
  }, [posts]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setLoadingMore(false);
    setError(null);
    try {
      const page = await socialApi.feed(scope, null);
      if (id !== request.current) return;
      setPosts(page.posts);
      setCursor(page.nextCursor);
      setFresh(0);
      setNow(Date.now());
    } catch (e) {
      if (id === request.current) setError(messageOf(e));
    }
  }, [scope]);

  useEffect(() => {
    setPosts(null);
    setCursor(null);
    void refresh();
    return () => {
      request.current += 1;
    };
  }, [refresh]);

  const pull = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    const id = request.current;
    setLoadingMore(true);
    try {
      const page = await socialApi.feed(scope, cursor);
      if (id !== request.current) return;
      setPosts((l) => {
        const seen = new Set(l?.map((p) => p.id));
        return [...(l ?? []), ...page.posts.filter((p) => !seen.has(p.id))];
      });
      setCursor(page.nextCursor);
    } catch (e) {
      if (id === request.current) setError(messageOf(e));
    } finally {
      if (id === request.current) setLoadingMore(false);
    }
  };

  const patch = useCallback((id: string, change: Partial<Post>) => setPosts((l) => l?.map((p) => (p.id === id ? { ...p, ...change } : p)) ?? null), []);

  const remove = useCallback((id: string, why: string | null) => {
    setOpenPostId((o) => (o?.id === id ? null : o));
    setPosts((l) => l?.filter((p) => p.id !== id) ?? null);
    setError(why);
  }, []);

  // Keeps the screen current without being asked. Failures stay quiet: the next round tries again.
  usePolling(async () => {
    const mayApply = guard.begin();
    if (!latest.current || !mayApply) return;
    const id = request.current;
    if (openId) {
      try {
        const post = await socialApi.post(openId);
        if (id === request.current && mayApply()) patch(openId, post);
      } catch (e) {
        if (e instanceof SocialError && e.code === 'NOT_FOUND') remove(openId, GONE);
      }
      return;
    }
    const page = await socialApi.feed(scope, null);
    const current = latest.current;
    if (id !== request.current || !mayApply() || !current) return;
    const merged = mergeFeed(current, page);
    // Adding posts above would move what the user is reading, so offer them instead.
    const hold = scrolled.current && merged.fresh > 0;
    setPosts(hold ? merged.posts.filter((p) => current.some((c) => c.id === p.id)) : merged.posts);
    setFresh(hold ? merged.fresh : 0);
    if (merged.posts.length === page.posts.length) setCursor(page.nextCursor);
    setNow(Date.now());
  }, LIVE_MS);

  const showFresh = () => {
    selection();
    list.current?.scrollToOffset({ offset: 0, animated: true });
    void refresh();
  };

  // Shown immediately, then corrected by the server's count, or undone if it fails.
  const like = useCallback(
    (post: Post) => {
      const liked = !post.likedByMe;
      patch(post.id, { likedByMe: liked, likeCount: Math.max(0, post.likeCount + (liked ? 1 : -1)) });
      guard.track(likes.set(post.id, liked)).then(
        // Null: tapped again in the meantime, and that tap reports the result.
        (r) => r && patch(post.id, r),
        (e: unknown) => {
          patch(post.id, { likedByMe: post.likedByMe, likeCount: post.likeCount });
          setError(messageOf(e));
        },
      );
    },
    [patch, guard],
  );

  const open = useCallback((p: Post) => setOpenPostId({ id: p.id, typing: false }), []);
  const comment = useCallback((p: Post) => setOpenPostId({ id: p.id, typing: true }), []);
  const menu = useCallback((p: Post) => {
    setMenuId(p.id);
  }, []);
  const close = useCallback(() => setOpenPostId(null), []);
  const closeEdit = useCallback(() => setEditId(null), []);
  const openPost = posts?.find((p) => p.id === openId);
  const editPost = posts?.find((p) => p.id === editId);

  const confirmDelete = (id: string) =>
    Alert.alert('Delete this post?', 'Its comments and likes are deleted too. Territory you won is kept, and the route stays on your phone, so you can share it again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void guard.track(socialApi.deletePost(id)).then(
            () => remove(id, null),
            (e: unknown) => setError(messageOf(e)),
          ),
      },
    ]);

  return (
    <View style={s.root}>
      <View style={s.header}>
        <Text style={s.title}>Community</Text>
        <ScalePressable accessibilityRole="button" accessibilityLabel="Share an activity" haptic="selection" scaleTo={0.94} onPress={onShare} style={s.share}>
          <Icon name="plus" size={18} color={colors.accentText} />
          <Text style={s.shareText}>Share</Text>
        </ScalePressable>
      </View>
      <View style={s.scope}>
        <Segmented options={[{ key: 'all', label: 'Everyone' }, { key: 'mine', label: 'My posts' }]} value={scope} onChange={setScope} />
      </View>
      {fresh > 0 && (
        <FadeInView duration={180} offsetY={-8} style={s.freshWrap}>
          <ScalePressable accessibilityRole="button" onPress={showFresh} scaleTo={0.95} style={s.fresh}>
            <Icon name="arrow-up" size={14} color={colors.accentText} />
            <Text style={s.freshText}>{fresh === 1 ? '1 new post' : `${fresh} new posts`}</Text>
          </ScalePressable>
        </FadeInView>
      )}
      {error && posts && (
        <FadeInView duration={180} offsetY={-4}>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss message" onPress={() => setError(null)} style={s.banner}>
            <Text style={s.bannerText}>{error}</Text>
          </Pressable>
        </FadeInView>
      )}
      <FlatList
        ref={list}
        onScroll={(e) => {
          scrolled.current = e.nativeEvent.contentOffset.y > 120;
        }}
        scrollEventThrottle={100}
        data={posts ?? []}
        keyExtractor={(p) => p.id}
        renderItem={({ item }) => <PostCard post={item} units={units} now={now} onLike={like} onOpen={open} onComment={comment} onMenu={menu} />}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void pull()} tintColor={colors.accentLight} colors={[colors.accent]} progressBackgroundColor={colors.panel} />}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.6}
        initialNumToRender={3}
        windowSize={7}
        ListEmptyComponent={<Empty loading={posts === null && !error} error={posts === null ? error : null} mine={scope === 'mine'} onRetry={() => void refresh()} onShare={onShare} />}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.accentLight} style={{ marginVertical: 16 }} /> : undefined}
      />
      {openPost && (
        <PostScreen
          key={openPost.id}
          post={openPost}
          startTyping={openPostId?.typing ?? false}
          error={error}
          onBack={close}
          onLike={like}
          onMenu={menu}
          onCommentCount={(id, commentCount) => patch(id, { commentCount })}
        />
      )}
      {editPost && (
        <EditPostScreen
          post={editPost}
          onBack={closeEdit}
          onSave={async (change) => {
            patch(editPost.id, await guard.track(socialApi.editPost(editPost.id, change)));
            closeEdit();
          }}
        />
      )}
      <ActionSheet
        visible={menuId !== null}
        title="Your post"
        onClose={() => setMenuId(null)}
        actions={
          menuId
            ? [
                { icon: 'edit-2', label: 'Edit title and caption', onPress: () => setEditId(menuId) },
                { icon: 'trash-2', label: 'Delete post', danger: true, onPress: () => confirmDelete(menuId) },
              ]
            : []
        }
      />
    </View>
  );
}

function Empty(props: { loading: boolean; error: string | null; mine: boolean; onRetry: () => void; onShare: () => void }) {
  if (props.loading) return <ActivityIndicator color={colors.accentLight} style={{ marginTop: 80 }} />;
  return (
    <View style={s.empty}>
      <Icon name={props.error ? 'wifi-off' : 'users'} size={34} color={colors.dim} />
      <Text style={s.emptyTitle}>{props.error ? 'Community is unavailable' : props.mine ? 'You have not shared anything yet' : 'No activities yet'}</Text>
      <Text style={s.emptyText}>{props.error ?? 'Share a finished walk or run to claim its territory and show everyone your route.'}</Text>
      {props.error ? <PillButton label="Try again" onPress={props.onRetry} style={s.emptyBtn} /> : <PillButton label="Share an activity" onPress={props.onShare} style={s.emptyBtn} />}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: insets.top },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, height: 52 },
  title: { color: colors.text, fontFamily: fonts.bold, fontSize: 24 },
  share: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingLeft: 12, paddingRight: 16, borderRadius: 19, backgroundColor: colors.accent },
  shareText: { color: colors.accentText, fontFamily: fonts.semibold, fontSize: 14 },
  scope: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 12 },
  list: { flexGrow: 1, gap: 14, paddingBottom: 20 },
  freshWrap: { position: 'absolute', top: insets.top + 118, alignSelf: 'center', zIndex: 2 },
  fresh: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: colors.accent, elevation: 4 },
  freshText: { color: colors.accentText, fontFamily: fonts.semibold, fontSize: 13 },
  banner: { marginHorizontal: 16, marginBottom: 10, borderRadius: 12, padding: 10, backgroundColor: '#3A2A10' },
  bannerText: { color: colors.orange, fontFamily: fonts.regular, fontSize: 12 },
  empty: { alignItems: 'center', paddingHorizontal: 40, paddingTop: 70, gap: 10 },
  emptyTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 17, textAlign: 'center' },
  emptyText: { color: colors.dim, fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  emptyBtn: { marginTop: 10 },
});
