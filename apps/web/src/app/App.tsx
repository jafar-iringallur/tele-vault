import { useEffect, useRef, useState } from 'react';
import { ConnectServer } from '../features/auth/ConnectServer';
import { hasServer } from '../lib/env';
import { startAutoBackup } from '../lib/cameraBackup';
import { installBackButton } from '../lib/nativeBack';
import { startShareTarget } from '../lib/shareTarget';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Setup } from '../features/auth/Setup';
import { Unlock } from '../features/auth/Unlock';
import { DialogHost } from '../components/dialogs';
import { AppLockScreen } from '../components/AppLockScreen';
import { startAppLock } from '../lib/appLock';
import { DesktopDrive } from '../features/browser/DesktopDrive';
import { MobileDrive } from '../features/browser/MobileDrive';
import { MobileSettings, MobileTrash } from '../features/browser/MobileScreens';
import { DesktopTrash } from '../features/browser/Trash';
import { useIsMobile } from '../lib/useIsMobile';
import { SharePage } from '../features/share/SharePage';
import { SharedLinks } from '../features/share/SharedLinks';
import { DesktopShell } from './desktop/DesktopShell';
import { MobileShell } from './mobile/MobileShell';
import { TransfersPanel } from '../features/upload/TransfersPanel';
import { startLiveShareSync } from '../lib/share';
import { loadFromCache, startBackgroundSync, syncNow, useDrive } from '../lib/drive/store';
import { startAutoLock, useSession } from '../lib/session';
import { retryPending } from '../lib/transfers';
import { ArchivedPeopleScreen, PeopleScreen, PersonScreen } from '../features/people/People';
import { startFaces } from '../lib/faces/store';

/** Redirects to /unlock when keys are missing; runs the first load and background sync. */
function LockGuard({ children }: { children: React.ReactNode }) {
  const phase = useSession((s) => s.phase);

  useEffect(() => {
    if (phase !== 'unlocked') return;
    void (async () => {
      await loadFromCache(); // render at once from the encrypted mirror
      await syncNow(); // then catch up in the background
      await retryPending();
      void startFaces();
    })();
    const faceTimer = setInterval(() => void startFaces(), 300_000);
    const stopSync = startBackgroundSync();
    const stopLive = startLiveShareSync();
    const stopAuto = startAutoBackup();
    const stopShare = startShareTarget();
    return () => {
      clearInterval(faceTimer);
      stopShare();
      stopSync();
      stopLive();
      stopAuto();
    };
  }, [phase]);

  if (phase === 'boot') return <Splash />;
  if (phase === 'uninitialized') return <Navigate to="/setup" replace />;
  if (phase !== 'unlocked') return <Navigate to="/unlock" replace />;
  return <>{children}</>;
}

/** Dev-only: shows sample data without unlocking a vault (see lib/demo.ts). */
function DemoGuard({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    void import('../lib/demo').then((m) => m.seedDemo());
  }, []);
  return <>{children}</>;
}
const Guard =
  import.meta.env.DEV && localStorage.getItem('tv-demo') === '1' ? DemoGuard : LockGuard;

const Splash = () => (
  <div className="flex h-full items-center justify-center">
    <div className="spinner dark" />
  </div>
);

function Toast() {
  const toast = useDrive((s) => s.toast);
  const set = useDrive((s) => s.setToast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => set(null), 5000);
    return () => clearTimeout(t);
  }, [toast, set]);
  if (!toast) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(88px+env(safe-area-inset-bottom))] z-[70] mx-auto max-w-sm rounded-2xl bg-paper2 px-4 py-3 text-sm shadow-[var(--shadow-menu)] md:inset-x-auto md:bottom-6 md:left-6 md:mx-0"
    >
      {toast}
    </div>
  );
}

function AppInner() {
  const phase = useSession((s) => s.phase);
  const loc = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  useEffect(
    () =>
      installBackButton((to, o) =>
        typeof to === 'number' ? navRef.current(to) : navRef.current(to, o),
      ),
    [],
  );
  const mobile = useIsMobile();

  const [connected, setConnected] = useState(hasServer());

  useEffect(() => {
    if (!connected) return;
    void useSession.getState().boot();
    startAutoLock();
  }, [connected]);

  if (!connected) return <ConnectServer onConnected={() => setConnected(true)} />;

  if (phase === 'boot') return <Splash />;
  if (phase === 'offline') {
    return (
      <main className="p-6">
        <p className="error">Cannot reach the TeleVault server.</p>
        <button className="btn mt-3" onClick={() => void useSession.getState().boot()}>
          Retry
        </button>
      </main>
    );
  }

  return (
    <>
      <Routes>
        <Route path="/setup" element={<Setup />} />
        <Route path="/unlock" element={<Unlock />} />
        <Route path="/s/:id" element={<SharePage />} />
        <Route element={<Guard>{mobile ? <MobileShell /> : <DesktopShell />}</Guard>}>
          <Route path="/f/:folderId" element={mobile ? <MobileDrive /> : <DesktopDrive />} />
          <Route path="/people" element={<PeopleScreen mobile={mobile} />} />
          <Route path="/people/archived" element={<ArchivedPeopleScreen mobile={mobile} />} />
          <Route path="/people/:key" element={<PersonScreen mobile={mobile} />} />
          <Route path="/trash" element={mobile ? <MobileTrash /> : <DesktopTrash />} />
          <Route path="/shared" element={<SharedLinks mobile={mobile} />} />
          <Route
            path="/starred"
            element={mobile ? <MobileDrive starred /> : <DesktopDrive starred />}
          />
          <Route
            path="/settings"
            element={mobile ? <MobileSettings /> : <Navigate to="/f/root" replace />}
          />
        </Route>
        <Route
          path="*"
          element={
            <Navigate
              to={phase === 'uninitialized' ? '/setup' : '/f/root'}
              replace
              state={{ from: loc.pathname }}
            />
          }
        />
      </Routes>
      <TransfersPanel />
      <Toast />
      <DialogHost />
    </>
  );
}

export function App() {
  useEffect(() => startAppLock(), []);
  return (
    <>
      <AppInner />
      <AppLockScreen />
    </>
  );
}
