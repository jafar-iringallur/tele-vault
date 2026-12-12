import { useSession } from '../lib/session';
import { REMEMBER_DAYS } from '../lib/deviceSession';

/** Switch for "stay unlocked on this device". Used on the unlock screen and in settings. */
export function KeepUnlocked({ onChange }: { onChange?: (on: boolean) => void }) {
  const remember = useSession((s) => s.remember);
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm leading-5">
      <input
        type="checkbox"
        className="mt-0.5 size-5 flex-none accent-[var(--accent)]"
        checked={remember}
        onChange={(e) => {
          useSession.getState().setRemember(e.target.checked);
          onChange?.(e.target.checked);
        }}
      />
      <span>
        Keep me unlocked on this device
        <span className="block text-xs text-sub">
          Skips the password after a refresh for up to {REMEMBER_DAYS} days. Only on your own
          devices.
        </span>
      </span>
    </label>
  );
}
