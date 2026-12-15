import { registerRootComponent } from 'expo';

// Side-effect import: defines the background location task at module scope, before any component mounts.
// The OS can start the JS runtime just to deliver locations, so this must not live inside React code.
import './src/features/tracking/backgroundTask';
import App from './App';

registerRootComponent(App);
