import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { Sheet } from './Sheet';
import {
  installSheetSeen,
  markInstallSheetSeen,
  promptInstall,
  useInstallMode,
} from '../lib/install';

const BENEFITS: [string, string][] = [
  ['Opens like a real app', 'Full screen, with its own icon on your home screen.'],
  ['One-tap access', 'Launch it instantly, with no browser bars in the way.'],
  ['Still private', 'Everything stays encrypted on your device. Nothing new is shared.'],
];

const Step = ({ n, children }: { n: number; children: React.ReactNode }) => (
  <li className="flex items-center gap-3">
    <span className="grid size-7 flex-none place-items-center rounded-full bg-accentsoft text-sm font-semibold text-accent">
      {n}
    </span>
    <span className="text-[15px] leading-6">{children}</span>
  </li>
);

/** Bottom sheet that offers to install the PWA. `open` forces it (Settings); otherwise once. */
export function InstallSheet({ open, onClose }: { open?: boolean; onClose?: () => void }) {
  const mode = useInstallMode();
  const [auto, setAuto] = useState(false);

  // Offer it by itself once, a moment after the vault opens, never while installed.
  useEffect(() => {
    if (installSheetSeen()) return;
    const t = setTimeout(() => setAuto(true), 1800);
    return () => clearTimeout(t);
  }, []);

  const show = mode !== null && (open || auto);
  if (!show) return null;

  const close = () => {
    markInstallSheetSeen();
    setAuto(false);
    onClose?.();
  };

  return (
    <Sheet onClose={close} title="">
      <div className="flex flex-col items-center px-2 pt-1 pb-2 text-center">
        <img
          src="/icon-192.png"
          alt=""
          width={72}
          height={72}
          className="rounded-[18px] shadow-[var(--shadow-menu)]"
        />
        <h2 className="mt-4 text-[22px] font-bold tracking-tight">Install TeleVault</h2>
        <p className="mt-1 text-sm text-sub">Add it to your home screen for the best experience.</p>

        <ul className="mt-5 flex w-full flex-col gap-3 text-left">
          {BENEFITS.map(([t, d]) => (
            <li key={t} className="flex items-start gap-3">
              <Icon name="checkCircle" size={22} className="mt-0.5 flex-none text-accent" />
              <span className="text-sm leading-5">
                <strong className="font-semibold">{t}</strong>
                <span className="block text-sub">{d}</span>
              </span>
            </li>
          ))}
        </ul>

        {mode === 'ios' && (
          <ol className="mt-5 flex w-full flex-col gap-3 rounded-2xl bg-fill p-4 text-left">
            <Step n={1}>
              Tap the <Icon name="share" size={18} className="mx-0.5 inline align-text-bottom" />{' '}
              <strong>Share</strong> button in Safari
            </Step>
            <Step n={2}>
              Choose <strong>Add to Home Screen</strong>
            </Step>
            <Step n={3}>
              Tap <strong>Add</strong>
            </Step>
          </ol>
        )}

        <div className="mt-6 flex w-full flex-col gap-2">
          {mode === 'native' ? (
            <button
              className="btn btn-primary btn-block"
              onClick={() => void promptInstall().then(close)}
            >
              Install app
            </button>
          ) : (
            <button className="btn btn-primary btn-block" onClick={close}>
              Got it
            </button>
          )}
          {mode === 'native' && (
            <button className="btn btn-text btn-block" onClick={close}>
              Not now
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
