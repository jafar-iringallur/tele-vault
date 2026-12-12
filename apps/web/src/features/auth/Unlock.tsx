import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../lib/session';
import { AuthLayout as AuthCard } from './AuthLayout';
import { KeepUnlocked } from '../../components/KeepUnlocked';

export function Unlock() {
  const nav = useNavigate();
  const phase = useSession((s) => s.phase);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (phase === 'unlocked') nav('/f/root', { replace: true });
  }, [phase, nav]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await useSession.getState().unlock(password, useSession.getState().remember);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlock.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Welcome back" subtitle="Enter your master password to unlock your vault">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label className="field">
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder=" "
            aria-label="Master password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <span>Master password</span>
        </label>
        <KeepUnlocked />
        {error && <p className="error">{error}</p>}
        <div className="flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={busy || !password}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </div>
      </form>
    </AuthCard>
  );
}
