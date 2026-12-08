import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Android shell for the existing Vite build.
 * `webDir` is the same `dist/` the website deploys. The web `base` stays `/`,
 * and the WebView loads it from https://localhost so Web Crypto has a secure context.
 * App id and display name live here so they are easy to change.
 */
const config: CapacitorConfig = {
  appId: 'com.satsorter.app',
  appName: 'Sat Sorter',
  webDir: 'dist',
  android: {
    // Draw under the status bar and gesture bar, then inset the WebView
    // so content is not hidden. CSS safe-area insets stay available on the web.
    adjustMarginsForEdgeToEdge: 'force',
    backgroundColor: '#171412',
    // Lets the WebView open ws://127.0.0.1 (Citrine). The network security
    // config still refuses cleartext to every other host. See docs/PHONE_RELAYS.md.
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
    hostname: 'localhost',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: '#171412',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      overlaysWebView: true,
      style: 'LIGHT',
      backgroundColor: '#171412',
    },
  },
};

export default config;
