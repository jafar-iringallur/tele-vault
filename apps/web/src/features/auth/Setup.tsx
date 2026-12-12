import { MIN_PASSWORD_LENGTH, toB64u, toBase32, type VaultSetupMaterial } from '@televault/shared';
import { useMemo, useState } from 'react';
import { Icon } from '../../components/icons';
import { AuthLayout as AuthCard } from './AuthLayout';
import { useNavigate } from 'react-router-dom';
import { api, type TgCheck } from '../../lib/api/client';
import { createVaultInWorker } from '../../lib/crypto/kdf';
import { passwordStrength } from '../../lib/format';
import { useSession } from '../../lib/session';

type Step = 'telegram' | 'password' | 'creating' | 'recovery' | 'confirm';

const b64 = toB64u;

export function Setup() {
  const nav = useNavigate();
  const [step, setStep] = useState<Step>('telegram');
  const [secret, setSecret] = useState('');
  const [check, setCheck] = useState<TgCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [vault, setVault] = useState<VaultSetupMaterial | null>(null);

  const groups = useMemo(
    () => (vault ? (toBase32(vault.recoveryKey).match(/.{1,4}/g) ?? []) : []),
    [vault],
  );
  const [picks] = useState(() => {
    const idx = Array.from({ length: 13 }, (_, i) => i).sort(() => Math.random() - 0.5);
    return idx.slice(0, 3).sort((a, b) => a - b);
  });
  const [typed, setTyped] = useState(['', '', '']);

  const runCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setCheck(null);
    setChecking(true);
    try {
      const r = await api.tgCheck(secret);
      setCheck(r);
      if (r.ok) setStep('password');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check failed.');
    } finally {
      setChecking(false);
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD_LENGTH)
      return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== again) return setError('The passwords do not match.');
    setStep('creating');
    try {
      const v = await createVaultInWorker(password);
      await api.setup({
        setupSecret: secret,
        kdfSalt: b64(v.kdfSalt),
        kdfParams: v.kdfParams,
        mkWrappedPdk: b64(v.mkWrappedPdk),
        mkWrappedRk: b64(v.mkWrappedRk),
        authHash: b64(v.authHash),
        recoveryAuthHash: b64(v.recoveryAuthHash),
      });
      await useSession.getState().adoptNewVault(v);
      setVault(v);
      setStep('recovery');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
      setStep('password');
    }
  };

  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = picks.every((p, i) => typed[i]!.trim().toUpperCase() === groups[p]);
    if (!ok) return setError('Those groups do not match your recovery key. Check and try again.');
    nav('/f/root', { replace: true });
  };

  const strength = passwordStrength(password);
  const stepNo = step === 'telegram' ? 1 : step === 'password' || step === 'creating' ? 2 : 3;
  const field = (props: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) => {
    const { label, ...rest } = props;
    return (
      <label className="field">
        <input placeholder=" " aria-label={label} {...rest} />
        <span>{label}</span>
      </label>
    );
  };

  return (
    <AuthCard title="Set up TeleVault" subtitle={`Step ${stepNo} of 3`}>
      {step === 'telegram' && (
        <form onSubmit={runCheck} className="flex flex-col gap-4">
          <p className="text-sub text-sm leading-6">
            Files are stored encrypted in a private Telegram channel through your bot. Create the
            bot with @BotFather, add it as an administrator of a private channel, and set{' '}
            <code className="rounded bg-fill px-1">TG_BOT_TOKEN</code> and{' '}
            <code className="rounded bg-fill px-1">TG_CHAT_ID</code> on the Worker (see the README).
          </p>
          {field({
            label: 'Setup secret',
            type: 'password',
            autoComplete: 'off',
            value: secret,
            onChange: (e) => setSecret(e.target.value),
          })}
          {check && !check.ok && (
            <ul className="error list-disc rounded-xl bg-danger/10 py-2 pr-3 pl-7">
              {check.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {error && <p className="error">{error}</p>}
          <div className="flex justify-end">
            <button className="btn btn-primary" type="submit" disabled={checking || !secret}>
              {checking ? 'Checking…' : 'Check bot'}
            </button>
          </div>
        </form>
      )}
      {step === 'password' && (
        <form onSubmit={create} className="flex flex-col gap-4">
          <p className="flex items-center gap-2 rounded-xl bg-success/12 px-3 py-2 text-sm text-success">
            <Icon name="check" size={18} />
            Telegram is ready{check?.bot ? ` — @${check.bot}` : ''}
            {check?.channel ? ` → “${check.channel}”` : ''}
          </p>
          <p className="text-sub text-sm leading-6">
            Choose a master password. It encrypts everything on this device. Nobody, including us,
            can reset it.
          </p>
          {field({
            label: 'Master password',
            type: 'password',
            autoComplete: 'new-password',
            value: password,
            onChange: (e) => setPassword(e.target.value),
          })}
          <div className="bar" aria-label="Password strength">
            <div style={{ width: `${(strength / 4) * 100}%` }} />
          </div>
          {field({
            label: 'Confirm password',
            type: 'password',
            autoComplete: 'new-password',
            value: again,
            onChange: (e) => setAgain(e.target.value),
          })}
          {error && <p className="error">{error}</p>}
          <div className="flex justify-end">
            <button className="btn btn-primary" type="submit">
              Create vault
            </button>
          </div>
        </form>
      )}
      {step === 'creating' && (
        <div className="flex items-center gap-4 py-6">
          <div className="spinner dark" />
          <p className="text-sub">Creating your vault. Deriving keys takes a moment…</p>
        </div>
      )}
      {step === 'recovery' && (
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-6">
            <strong>Save your recovery key.</strong> It is the only way back in if you forget your
            password. It is shown once and never stored.
          </p>
          <div
            className="rounded-2xl bg-fill p-4 font-mono text-lg tracking-wider break-words select-all"
            data-testid="recovery-key"
          >
            {groups.join(' ')}
          </div>
          <div className="flex justify-end gap-2">
            <button
              className="btn"
              onClick={() => void navigator.clipboard?.writeText(groups.join(' '))}
            >
              Copy
            </button>
            <button className="btn btn-primary" onClick={() => setStep('confirm')}>
              I saved it
            </button>
          </div>
        </div>
      )}
      {step === 'confirm' && (
        <form onSubmit={confirm} className="flex flex-col gap-4">
          <p className="text-sm">Type these groups of your recovery key to confirm you saved it.</p>
          {picks.map((p, i) => (
            <label key={p} className="field">
              <input
                placeholder=" "
                aria-label={`Group ${p + 1}`}
                maxLength={4}
                className="font-mono"
                value={typed[i]}
                onChange={(e) => setTyped(typed.map((t, j) => (j === i ? e.target.value : t)))}
              />
              <span>{`Group ${p + 1}`}</span>
            </label>
          ))}
          {error && <p className="error">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-text" onClick={() => setStep('recovery')}>
              Show key again
            </button>
            <button className="btn btn-primary" type="submit">
              Finish
            </button>
          </div>
        </form>
      )}
    </AuthCard>
  );
}
