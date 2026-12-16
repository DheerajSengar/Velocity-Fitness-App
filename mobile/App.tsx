import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { DEFAULT_NAME } from './src/features/profile/profileLogic';
import { SettingsProvider, useSettings } from './src/features/profile/settings';
import { PlayScreen } from './src/features/tracking/PlayScreen';
import { RoutesScreen } from './src/features/routes/RoutesScreen';
import { AuthScreen } from './src/features/auth/AuthScreen';
import { CommunityScreen } from './src/features/community/screens/CommunityScreen';
import { ShareScreen } from './src/features/community/screens/ShareScreen';
import { EditProfileScreen } from './src/features/profile/screens/EditProfileScreen';
import { FaqScreen } from './src/features/profile/screens/FaqScreen';
import { ProfileStatsScreen } from './src/features/profile/screens/ProfileStatsScreen';
import { SettingsScreen } from './src/features/profile/screens/SettingsScreen';
import { socialApi } from './src/features/community/runtime';
import { installGlobalErrorCapture, recordEvent } from './src/shared/observability/telemetry';
import { FadeInView } from './src/shared/ui/animations';
import { TabBar, type Tab } from './src/shared/ui/TabBar';
import { colors } from './src/shared/ui/theme';

type Screen = Tab | 'share' | 'viewProfile' | 'editProfile' | 'faq';

const isTab = (s: Screen): s is Tab => s === 'play' || s === 'routes' || s === 'community' || s === 'settings';

export default function App() {
  // Wait for the fonts (a few hundred ms, bundled locally) so text never flashes in the wrong typeface. If loading
  // fails we render anyway with the system font rather than leaving the app blank.
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <SettingsProvider>
      <Shell />
    </SettingsProvider>
  );
}

function Shell() {
  const { update } = useSettings();
  /** 'checking' only lasts until the phone's saved sign-in has been read. */
  const [auth, setAuth] = useState<'checking' | 'out' | 'in'>('checking');
  const [screen, setScreen] = useState<Screen>('play');
  /** The recording being shared, and where Back returns to. A null id lets the user pick one. */
  const [sharing, setSharing] = useState<{ sessionId: string | null; from: Tab }>({ sessionId: null, from: 'community' });
  /** Recording, paused or reading a summary: the tab bar is hidden so a stray tap cannot leave it. */
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return installGlobalErrorCapture();
  }, []);

  useEffect(() => {
    recordEvent('screen_view', { screen });
  }, [screen]);

  useEffect(() => {
    let alive = true;
    socialApi.hasSession().then(
      (signedIn) => alive && setAuth(signedIn ? 'in' : 'out'),
      () => alive && setAuth('out'),
    );
    // Signing out, or the server ending the session, both come through here.
    const stopListening = socialApi.onSignedOut(() => {
      setScreen('play');
      setBusy(false);
      setAuth('out');
      // The next person to sign in on this phone must not inherit this profile.
      void update({ name: DEFAULT_NAME, photo: null });
    });
    return () => {
      alive = false;
      stopListening();
    };
  }, [update]);

  const toPlay = useCallback(() => setScreen('play'), []);
  const toSettings = useCallback(() => setScreen('settings'), []);
  const toCommunity = useCallback(() => setScreen('community'), []);
  const share = (sessionId: string | null, from: Tab) => {
    setSharing({ sessionId, from });
    setScreen('share');
  };

  if (auth === 'checking') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  if (auth === 'out') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="light" />
        <AuthScreen
          onDone={() => {
            setScreen('play');
            setAuth('in');
          }}
        />
      </View>
    );
  }
  // Each screen is shown on its own: one live map at a time, and tracking state lives in the singleton service.
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style="light" />
      <FadeInView key={screen} duration={180} offsetY={4} style={{ flex: 1 }}>
        {screen === 'play' && <PlayScreen onOpenProfile={toSettings} onBusyChange={setBusy} onShare={(id) => share(id, 'play')} />}
        {screen === 'routes' && <RoutesScreen onBack={toPlay} onOpenCommunity={toCommunity} onShare={(id) => share(id, 'routes')} />}
        {screen === 'community' && <CommunityScreen onBack={toPlay} onShare={() => share(null, 'community')} />}
        {screen === 'share' && <ShareScreen sessionId={sharing.sessionId} onBack={() => setScreen(sharing.from)} onShared={toCommunity} />}
        {screen === 'settings' && (
          <SettingsScreen onBack={toPlay} onEditProfile={() => setScreen('editProfile')} onViewProfile={() => setScreen('viewProfile')} onFaq={() => setScreen('faq')} />
        )}
        {screen === 'viewProfile' && <ProfileStatsScreen onBack={toSettings} onEdit={() => setScreen('editProfile')} />}
        {screen === 'editProfile' && <EditProfileScreen onBack={toSettings} />}
        {screen === 'faq' && <FaqScreen onBack={toSettings} />}
      </FadeInView>
      {isTab(screen) && !(screen === 'play' && busy) && <TabBar active={screen} onChange={setScreen} />}
    </View>
  );
}
