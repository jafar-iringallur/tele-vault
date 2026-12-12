import { MIN_PASSWORD_LENGTH, toB64u, toBase32, type VaultSetupMaterial } from '@televault/shared';
import { useMemo, useState } from 'react';
import { Icon } from '../../components/icons';
import { AuthLayout as AuthCard } from './AuthLayout';
import { useNavigate } from 'react-router-dom';
import { api, type TgCheck } from '../../lib/api/client';
import { createVaultInWorker } from '../../lib/crypto/kdf';
import { passwordStrength } from '../../lib/format';
import { useSession } from '../../lib/session';

type Step = 'telegram' | 'password' | 'creating' | 'recovery';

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
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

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

  const keyText = groups.join(' ');

  const download = () => {
    const body = [
      'TeleVault recovery key',
      '',
      keyText,
      '',
      'This key is the only way back into your vault if you forget your master password.',
      'Anyone who has it and your channel can unlock your files. Store it somewhere safe and offline,',
      'and do not keep it next to your password.',
      '',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'televault-recovery-key.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaved(true);
  };

  const copy = async () => {
    await navigator.clipboard?.writeText(keyText);
    setCopied(true);
    setSaved(true);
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
            Enter the <code className="rounded bg-fill px-1">SETUP_SECRET</code> value you set when
            you deployed. It proves this deployment is yours.{' '}
            <a
              className="text-accent underline"
              href="https://github.com/jafar-iringallur/tele-vault#deploy-your-own"
              target="_blank"
              rel="noreferrer noopener"
            >
              Need help?
            </a>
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
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={download}>
              <Icon name="download" size={18} />
              Download
            </button>
            <button className="btn" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <label className="flex items-start gap-3 text-sm leading-5">
            <input
              type="checkbox"
              className="mt-0.5 size-5 accent-[var(--accent)]"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
            />
            I have saved my recovery key somewhere safe.
          </label>
          <div className="flex justify-end">
            <button
              className="btn btn-primary"
              disabled={!saved}
              onClick={() => nav('/f/root', { replace: true })}
            >
              Continue
            </button>
          </div>
        </div>
      )}
    </AuthCard>
  );
}
