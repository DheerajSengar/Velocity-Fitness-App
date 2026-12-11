import { useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import { DEFAULT_GAME_RULES } from '@fitness/geo-engine';
import { Icon, ScreenShell } from '../../ui/components';
import { colors, fonts } from '../../ui/theme';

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
    a: 'The app measures from GPS points, and GPS error can add a little extra distance on a noisy route. The number on screen is a local estimate; the server will recheck every route once it is connected.',
  },
  {
    q: 'Is my location uploaded?',
    a: 'No. Routes and settings stay on this phone. Uploading and territory capture are not connected yet.',
  },
  {
    q: 'Are the territories on the map real?',
    a: 'Not yet. The Territories switch previews loops from your own routes. Ownership against other players needs the server and accounts, which do not exist yet. Anything labelled DEMO is made-up test data.',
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