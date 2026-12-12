import { useState } from 'react';
import { normaliseServer, saveServer } from '../../lib/env';
import { AuthLayout as AuthCard } from './AuthLayout';

/** First screen of the Android app: which TeleVault server to talk to. */
export function ConnectServer({ onConnected }: { onConnected: () => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const origin = normaliseServer(value);
    if (!origin) return setError('Enter the address of your TeleVault, like my-vault.workers.dev.');
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${origin}/health`);
      const json = (await res.json()) as { ok?: boolean };
      if (!res.ok || json.ok !== true) throw new Error('not televault');
      saveServer(origin);
      onConnected();
    } catch {
      setError('That address did not answer like a TeleVault server. Check it and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title="Connect to your TeleVault"
      subtitle="Enter the address of the TeleVault you deployed. Your files stay on your own server."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label className="field">
          <input
            autoFocus
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder=" "
            aria-label="Server address"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <span>Server address</span>
        </label>
        {error && <p className="error">{error}</p>}
        <div className="flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={busy || !value.trim()}>
            {busy ? 'Checking…' : 'Connect'}
          </button>
        </div>
      </form>
    </AuthCard>
  );
}
