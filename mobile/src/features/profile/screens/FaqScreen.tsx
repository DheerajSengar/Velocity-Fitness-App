import { useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import { DEFAULT_GAME_RULES } from '@fitness/geo-engine';
import { Icon, ScreenShell } from '../../../shared/ui/components';
import { colors, fonts } from '../../../shared/ui/theme';

const w = DEFAULT_GAME_RULES.activities.walking;
const r = DEFAULT_GAME_RULES.activities.running;

/** Answers describe what the app does today. Numbers come from the game rules, so they cannot drift from the engine. */
const FAQS: Array<{ q: string; a: string }> = [
  {
    q: 'Why did tracking stop when I closed the app?',
    a: 'Android stops location tracking when an app is swiped away, and some phone makers also stop it to save battery. The app notices on the next start and offers to resume, finish or discard what was recorded. Keep the app open, or allow location "all the time" and exclude it from battery optimisation, for the most reliable recording.',
  },
  {
    q: 'How big does a loop have to be?',
    a: `A walk needs at least ${w.minRouteDistanceM} m and ${w.minEnclosedAreaM2.toLocaleString('en-US')} m² enclosed. A run needs ${r.minRouteDistanceM} m and ${r.minEnclosedAreaM2.toLocaleString('en-US')} m². These are starting values that may change after real-world testing.`,
  },
  {
    q: 'What does Pause do?',
    a: 'Pausing stops recording and does not count the paused time in your duration. The break shows up as a gap in the route, and long gaps can make a route fail the checks.',
  },
  {
    q: 'Why does the distance look different from my watch?',
    a: 'The app measures from GPS points, and GPS error can add a little extra distance on a noisy route. The number on screen is a local estimate; the server measures the route again when you share it.',
  },
  {
    q: 'Is my location uploaded?',
    a: 'Only when you share an activity. Its GPS points then go to the server, which checks the route and claims the territory. Other players see your name, your profile photo if you add one, the post and the territory. "Hide start and finish" is on by default, so they do not see where you began or ended. Routes you do not share stay on this phone.',
  },
  {
    q: 'Are the territories on the map real?',
    a: 'Solid coloured areas are land held by players right now. Share a looped walk or run to claim land, and cover at least half of a rival territory to take the part you circled. Dashed outlines on the Routes screen are your own loops you have not necessarily claimed. Anything labelled DEMO is made-up test data.',
  },
  {
    q: 'Do I need an account?',
    a: 'Yes. Create one with your name, email and a password, then sign in with the same email and password on any phone. Signing out keeps your posts and territory with your account and leaves the routes you recorded on this phone. Passwords cannot be reset in the app yet, so keep yours safe.',
  },
  {
    q: 'Can I change or delete what I shared?',
    a: 'Yes, at any time. Tap the three dots on your post to edit its title and caption or delete it, and the three dots on a comment to edit or delete that. You can also remove other people’s comments from your own posts, and take back a like by tapping it again. Deleting a post does not give up the territory it won.',
  },
];

export function FaqScreen({ onBack }: { onBack: () => void }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <ScreenShell title="FAQs" onBack={onBack}>
      {FAQS.map((f, i) => (
        <View key={f.q} style={s.item}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open === i }}
            onPress={() => {
              LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
              setOpen(open === i ? null : i);
            }}
            style={s.q}
          >
            <Text style={s.qText}>{f.q}</Text>
            <Icon name={open === i ? 'minus' : 'plus'} size={22} color={colors.mutedText} />
          </Pressable>
          {open === i && <Text style={s.a}>{f.a}</Text>}
        </View>
      ))}
    </ScreenShell>
  );
}

const s = StyleSheet.create({
  item: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  q: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 54, paddingVertical: 10 },
  qText: { flex: 1, color: colors.text, fontFamily: fonts.medium, fontSize: 14.5, lineHeight: 20 },
  a: { color: colors.mutedText, fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 19, paddingBottom: 14 },
});