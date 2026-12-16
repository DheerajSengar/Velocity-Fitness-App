import { memo } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { distanceUnit, distanceValue, playerColor, speedUnit, speedValue, type Units } from '../../profile/profileLogic';
import type { Post } from '../api';
import { ACTIVITY_NOUN, fmtArea, fmtDuration, shareText, timeAgo } from '../format';
import { socialApi } from '../runtime';
import { Avatar, Icon, type IconName } from '../../../shared/ui/components';
import { FadeInView, ScalePressable } from '../../../shared/ui/animations';
import { selection, tap, type HapticKind } from '../../../shared/ui/haptics';
import { Chip } from '../../../shared/ui/primitives';
import { colors, fonts } from '../../../shared/ui/theme';
import { RouteImage } from './RouteImage';

const CARD_MARGIN = 16;
const CARD_PADDING = 14;

interface Props {
  readonly post: Post;
  readonly units: Units;
  readonly now: number;
  readonly onLike: (post: Post) => void;
  /** Opens the post. Left out on the post's own page. */
  readonly onOpen?: (post: Post) => void;
  /** Edit or delete: only offered on the player's own posts. */
  readonly onMenu: (post: Post) => void;
  readonly onComment: (post: Post) => void;
}

export const PostCard = memo(function PostCard({ post, units, now, onLike, onOpen, onMenu, onComment }: Props) {
  const area = fmtArea(post.gainedM2 > 0 ? post.gainedM2 : post.areaM2);
  const taken = fmtArea(post.takenFromOthersM2);
  const open = onOpen && (() => onOpen(post));
  const share = () => {
    selection();
    Share.share({ message: shareText(post, units) }).catch(() => undefined);
  };
  return (
    <FadeInView duration={220} offsetY={8} style={s.card}>
      <Pressable onPress={open} disabled={!open} accessibilityRole={open ? 'button' : undefined} accessibilityLabel={`${post.title} by ${post.user.name}`} style={s.body}>
        <View style={s.header}>
          <Avatar name={post.user.name} photo={socialApi.photoUrl(post.user)} size={40} />
          <View style={s.who}>
            <View style={s.nameRow}>
              <Text style={s.name} numberOfLines={1}>{post.user.name}</Text>
              {post.user.isDemo && <Chip tone="dark" text="Demo" />}
              {post.mine && <Chip tone="green" text="You" />}
            </View>
            <Text style={s.meta}>{ACTIVITY_NOUN[post.activity]} · {timeAgo(post.createdAt, now)}{post.edited ? ' · Edited' : ''}</Text>
          </View>
          {post.mine && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit or delete post"
              onPress={() => {
                selection();
                onMenu(post);
              }}
              hitSlop={10}
              style={({ pressed }) => [s.more, pressed && { opacity: 0.6 }]}
            >
              <Icon name="more-horizontal" size={20} color={colors.mutedText} />
            </Pressable>
          )}
        </View>
        <View>
          <Text style={s.title}>{post.title}</Text>
          {post.caption !== '' && <Text style={s.caption} numberOfLines={open ? 4 : undefined}>{post.caption}</Text>}
        </View>
        <RouteImage line={post.line} rings={post.rings} color={playerColor(post.user.name, post.mine)} height={190} sideInset={CARD_MARGIN + CARD_PADDING} emptyText="No map to show: the route is very short, or its start and finish are hidden" />
        <View style={s.stats}>
          <Figure label="Distance" value={distanceValue(post.distanceM, units)} unit={distanceUnit(units)} />
          <Figure label="Time" value={fmtDuration(post.durationS)} />
          {post.areaM2 > 0 ? (
            <Figure label={post.gainedM2 > 0 ? 'Claimed' : 'Loop area'} value={area.value} unit={area.unit} highlight={post.gainedM2 > 0} />
          ) : (
            <Figure label="Avg. speed" value={speedValue(post.durationS > 0 ? post.distanceM / post.durationS : 0, units)} unit={speedUnit(units)} />
          )}
        </View>
        {post.takenFromOthersM2 >= 1 && (
          <View style={s.battle}>
            <Icon name="flag" size={14} color={colors.orange} />
            <Text style={s.battleText}>Took {taken.value} {taken.unit.toLowerCase()} from rivals</Text>
          </View>
        )}
      </Pressable>
      <View style={s.actions}>
        <Action
          icon="thumbs-up"
          label={post.likedByMe ? 'Liked' : 'Like'}
          count={post.likeCount}
          selected={post.likedByMe}
          haptic={post.likedByMe ? 'selection' : 'light'}
          hint={post.likedByMe ? 'Take back your like' : 'Like this post'}
          onPress={() => onLike(post)}
        />
        <Action icon="message-circle" label="Comment" count={post.commentCount} haptic="selection" hint="Comment on this post" onPress={() => onComment(post)} />
        <Action icon="share-2" label="Share" haptic="selection" hint="Send this post with another app" onPress={share} />
      </View>
    </FadeInView>
  );
});

function Action(props: { icon: IconName; label: string; count?: number; selected?: boolean; haptic?: HapticKind; hint: string; onPress: () => void }) {
  const color = props.selected ? colors.accentLight : colors.mutedText;
  return (
    <ScalePressable
      accessibilityRole="button"
      accessibilityLabel={props.count ? `${props.label}, ${props.count}` : props.label}
      accessibilityHint={props.hint}
      accessibilityState={{ selected: !!props.selected }}
      haptic={props.haptic}
      scaleTo={0.94}
      onPress={() => {
        if (!props.haptic) tap('light');
        props.onPress();
      }}
      style={s.action}
    >
      <Icon name={props.icon} size={18} color={color} />
      <Text style={[s.actionText, { color }]} numberOfLines={1}>
        {props.label}
        {props.count ? ` · ${props.count}` : ''}
      </Text>
    </ScalePressable>
  );
}

function Figure({ label, value, unit, highlight }: { label: string; value: string; unit?: string; highlight?: boolean }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.figureLabel}>{label}</Text>
      <Text style={[s.figureValue, highlight && { color: colors.accentLight }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
        {unit ? <Text style={s.figureUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginHorizontal: CARD_MARGIN, borderRadius: 22, backgroundColor: colors.panel },
  body: { padding: CARD_PADDING, paddingBottom: 12, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  who: { flex: 1, gap: 2 },
  more: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, color: colors.text, fontFamily: fonts.semibold, fontSize: 15 },
  meta: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12 },
  title: { color: colors.text, fontFamily: fonts.bold, fontSize: 17 },
  caption: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginTop: 4 },
  stats: { flexDirection: 'row', gap: 12 },
  figureLabel: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12 },
  figureValue: { color: colors.text, fontFamily: fonts.bold, fontSize: 18, marginTop: 2, fontVariant: ['tabular-nums'] },
  figureUnit: { fontFamily: fonts.semibold, fontSize: 11 },
  battle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  battleText: { color: colors.orange, fontFamily: fonts.medium, fontSize: 13 },
  actions: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  action: { flex: 1, height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  actionText: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 13 },
});
