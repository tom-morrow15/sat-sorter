import { Capacitor } from '@capacitor/core';

/** True inside the Capacitor Android (or iOS) shell. False in the browser and PWA. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function isAndroidApp(): boolean {
  return Capacitor.getPlatform() === 'android';
}
