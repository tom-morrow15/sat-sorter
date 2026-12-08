import { App } from '@capacitor/app';
import { Camera } from '@capacitor/camera';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativeApp } from '@/lib/platform';

/**
 * Android WebView setup that must not run in the browser.
 * Safe areas are applied natively (see capacitor.config.ts). The back button
 * closes an open dialog, walks history, then leaves the app.
 */
export function installNativeShell(): void {
  if (!isNativeApp()) return;

  document.documentElement.classList.add('native-app');

  StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  StatusBar.setStyle({ style: Style.Light }).catch(() => {});
  StatusBar.setBackgroundColor({ color: '#171412' }).catch(() => {});

  App.addListener('backButton', () => {
    const openOverlay = document.querySelector('[role="dialog"][data-state="open"]');
    if (openOverlay) {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
      }));
      return;
    }

    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) {
      window.history.back();
      return;
    }

    App.exitApp();
  }).catch(() => {});

  // If startup throws before React hides the splash, don't leave it up forever.
  window.setTimeout(() => {
    SplashScreen.hide().catch(() => {});
  }, 4000);
}

export function hideNativeSplash(): void {
  if (!isNativeApp()) return;
  SplashScreen.hide().catch(() => {});
}

/** Ask for the camera before a scanner starts. Browsers use the getUserMedia prompt instead. */
export async function ensureCameraPermission(): Promise<boolean> {
  if (!isNativeApp()) return true;

  try {
    const current = await Camera.checkPermissions();
    if (current.camera === 'granted') return true;
    const requested = await Camera.requestPermissions({ permissions: ['camera'] });
    return requested.camera === 'granted';
  } catch {
    return false;
  }
}
