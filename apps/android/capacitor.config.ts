import type { CapacitorConfig } from '@capacitor/cli';

// TV_DEV=1 lets a debug build talk to a plain-http dev server. Release builds never do.
const dev = process.env.TV_DEV === '1';

const config: CapacitorConfig = {
  appId: 'app.televault',
  appName: 'TeleVault',
  // The Android app bundles the same web build that the Worker serves.
  webDir: '../web/dist',
  android: { allowMixedContent: dev },
  server: { androidScheme: 'https', cleartext: dev },
};

export default config;
