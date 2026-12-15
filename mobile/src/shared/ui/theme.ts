import { StatusBar } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';

/** Dark map UI with a royal-blue accent. */
export const colors = {
  bg: '#04070F',
  sheet: '#070C19',
  panel: '#101A33',
  border: '#1C2B50',
  accent: '#4169E1', // royal blue
  accentText: '#FFFFFF',
  accentSoft: 'rgba(65,105,225,0.32)',
  accentLight: '#8FA9F5', // text/icons on dark surfaces where the accent itself is too dim
  accentDeep: '#14275A',
  muted: '#3A4663',
  mutedText: '#CBD5EE',
  dim: '#8D9AB8',
  text: '#FFFFFF',
  orange: '#FFAE52',
  orangeText: '#3A2100',
  blueChip: '#0C2A66',
  blueText: '#7FB0FF',
  danger: '#FF6B6B',
  overlay: 'rgba(4,7,15,0.84)',
} as const;

/**
 * Inter, loaded in App.tsx. Android picks a weight by font FAMILY, so each weight is its own name:
 * never combine these with fontWeight.
 */
export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

const system = initialWindowMetrics?.insets;

/**
 * The app draws edge-to-edge, so overlays must keep clear of the status and navigation bars themselves. Measured
 * from the device: the navigation bar is about 24 high with gestures but 48 with buttons. The app is portrait-only,
 * so the values never change while it runs.
 */
export const insets = {
  top: (system?.top ?? StatusBar.currentHeight ?? 24) + 6,
  bottom: Math.max(system?.bottom ?? 0, 10) + 12,
  /** Just the system navigation bar, for elements that bring their own padding. */
  navBar: system?.bottom ?? 0,
} as const;

/** Spacing above the tab bar, which already clears the navigation bar. */
export const ABOVE_TABS = 14;