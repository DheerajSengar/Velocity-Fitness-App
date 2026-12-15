import { useState } from 'react';
import { Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { checkEnv, readEnv } from '../../../shared/config/env';
import { staticMapUrl } from '../staticMap';
import { colors, fonts } from '../../../shared/ui/theme';

const env = readEnv();
const token = checkEnv(env).length === 0 ? env.mapboxAccessToken.trim() : '';

/** Still map picture of a route, `sideInset` narrower than the screen on each side. */
export function RouteImage(props: {
  line: ReadonlyArray<readonly [number, number]>;
  rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  color: string;
  height: number;
  sideInset: number;
  /** Shown when there is nothing to draw. */
  emptyText: string;
}) {
  const width = useWindowDimensions().width - props.sideInset * 2;
  const [failed, setFailed] = useState(false);
  const url = staticMapUrl({ line: props.line, rings: props.rings, color: props.color, width, height: props.height, token });
  return (
    <View style={[s.box, { height: props.height }]}>
      {url && !failed ? (
        <Image accessibilityLabel="Map of the route" source={{ uri: url }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setFailed(true)} />
      ) : (
        <Text style={s.empty}>{url ? 'Map picture could not be loaded' : props.emptyText}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderRadius: 16, overflow: 'hidden', backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  empty: { color: colors.dim, fontFamily: fonts.regular, fontSize: 12 },
});
