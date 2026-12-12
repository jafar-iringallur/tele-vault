import { App } from '@capacitor/app';
type Navigate = (to: string | number, o?: { replace?: boolean }) => void;
import { isNativeApp } from './env';
import { useAppLock } from './appLock';

/**
 * Android's back button: close an open sheet or dialog first, then go back one screen (the photo
 * viewer is a screen of its own, so this closes it), and only leave the app from the top screen.
 */
export function installBackButton(navigate: Navigate): () => void {
  if (!isNativeApp) return () => undefined;
  const handle = App.addListener('backButton', () => {
    if (useAppLock.getState().locked) {
      void App.exitApp();
      return;
    }
    if (document.querySelector('[role="dialog"]')) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else if (!/^\/f\/root\/?$/.test(window.location.pathname))
      navigate('/f/root', { replace: true });
    else void App.exitApp();
  });
  return () => void handle.then((h) => h.remove());
}
