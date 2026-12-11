import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { View } from 'react-native';
import { SettingsProvider } from './src/profile/settings';
import { PlayScreen } from './src/screens/PlayScreen';
import { RoutesScreen } from './src/screens/RoutesScreen';
import { EditProfileScreen } from './src/screens/profile/EditProfileScreen';
import { FaqScreen } from './src/screens/profile/FaqScreen';
import { ProfileStatsScreen } from './src/screens/profile/ProfileStatsScreen';
import { SettingsScreen } from './src/screens/profile/SettingsScreen';
import { colors } from './src/ui/theme';

type Screen = 'play' | 'routes' | 'settings' | 'viewProfile' | 'editProfile' | 'faq';

export default function App() {
  const [screen, setScreen] = useState<Screen>('play');
  // Wait for the fonts (a few hundred ms, bundled locally) so text never flashes in the wrong typeface. If loading
  // fails we render anyway with the system font rather than leaving the app blank.
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  // The Play screen stays mounted under the other screens would keep the map alive, but it is cheap to remount and
  // the tracking state lives in the singleton service, so each screen is shown on its own.
  const toPlay = () => setScreen('play');
  const toSettings = () => setScreen('settings');
  return (
    <SettingsProvider>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="light" />
        {screen === 'play' && <PlayScreen onOpenRoutes={() => setScreen('routes')} onOpenProfile={toSettings} />}
        {screen === 'routes' && <RoutesScreen onBack={toPlay} />}
        {screen === 'settings' && (
          <SettingsScreen onBack={toPlay} onEditProfile={() => setScreen('editProfile')} onViewProfile={() => setScreen('viewProfile')} onFaq={() => setScreen('faq')} />
        )}
        {screen === 'viewProfile' && <ProfileStatsScreen onBack={toSettings} onEdit={() => setScreen('editProfile')} />}
        {screen === 'editProfile' && <EditProfileScreen onBack={toSettings} />}
        {screen === 'faq' && <FaqScreen onBack={toSettings} />}
      </View>
    </SettingsProvider>
  );
}