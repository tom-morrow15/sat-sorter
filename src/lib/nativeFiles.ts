import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isNativeApp } from '@/lib/platform';

/**
 * Save a text file.
 * On the web this is the existing `<a download>` path.
 * In the Android app the WebView ignores that attribute, so the file is written
 * to the app cache and handed to the system share sheet (Save to Files, Drive, etc.).
 */
export async function downloadTextFile(filename: string, contents: string, mimeType: string): Promise<void> {
  if (isNativeApp()) {
    await shareTextFile(filename, contents);
    return;
  }

  const blob = new Blob([contents], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

async function shareTextFile(filename: string, contents: string): Promise<void> {
  const safeName = filename.replace(/[^\w.-]+/g, '-').replace(/^-+/, '') || 'sat-sorter.txt';
  const written = await Filesystem.writeFile({
    path: safeName,
    data: contents,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });

  try {
    await Share.share({
      title: safeName,
      url: written.uri,
      dialogTitle: 'Save file',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/cancel/i.test(message)) {
      throw new Error('Save cancelled');
    }
    throw error;
  }
}

/** `accept` values that the Android document picker actually matches. Web keeps its own filter. */
export function nativeFileAccept(webAccept: string, androidAccept: string): string {
  return isNativeApp() ? androidAccept : webAccept;
}
