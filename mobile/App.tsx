import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native';
import { PlayScreen } from './src/screens/PlayScreen';

export default function App() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
      <StatusBar style="dark" />
      <PlayScreen />
    </SafeAreaView>
  );
}
