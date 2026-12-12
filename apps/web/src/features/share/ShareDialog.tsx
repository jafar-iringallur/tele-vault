import { useEffect, useMemo, useState } from 'react';
import { askConfirm, Modal } from '../../components/dialogs';
import { Icon } from '../../components/icons';
import { useDrive } from '../../lib/drive/store';
import {
  MIN_LINK_PASSWORD,
  createShare,
  deleteShare,
  describeExpiry,
  loadShares,
  setShareExpiry,
  shareUrl,
  useShares,
  type ShareSelection,
} from '../../lib/share';
import type { Entry } from '../browser/useBrowser';
import type { ShareDto } from '../../lib/api/types';
import { ExpiryPicker, defaultExpiry, resolveExpiry, type ExpiryValue } from './ExpiryPicker';

const toast = (m: string) => useDrive.getState().setToast(m);

export async function copyLink(s: ShareDto): Promise<void> {
  try {
    await navigator.clipboard.writeText(await shareUrl(s));
    toast(s.hasPassword ? 'Link copied. Send the password separately.' : 'Link copied.');
  } catch {
    toast('Could not copy the link.');
  }
}

/** One existing link: expiry, copy, change expiry, delete. */
export function LinkRow({ s, title }: { s: ShareDto; title?: string }) {
  const [editing, setEditing] = useState(false);
  const [exp, setExp] = useState<ExpiryValue>(defaultExpiry());
  const [busy, setBusy] = useState(false);
  const { text, expired } = describeExpiry(s.expiresAt);

  const save = async () => {
    setBusy(true);
    try {
      await setShareExpiry(s.id, resolveExpiry(exp));
      setEditing(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change the expiry.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const ok = await askConfirm({
      title: 'Delete this link?',
      message: 'Anyone using it will lose access right away. This can’t be undone.',
      confirm: 'Delete link',
      danger: true,
    });
    if (ok) await deleteShare(s.id).catch(() => toast('Could not delete the link.'));
  };

  return (
    <li className="rounded-2xl bg-paper2 p-3">
      <div className="flex items-center gap-2">
        <Icon name={s.hasPassword ? 'lock' : 'link'} size={20} className="flex-none text-sub" />
        <div className="min-w-0 flex-1">
          {title && <div className="truncate text-[15px] font-medium">{title}</div>}
          <div className={`text-sm ${expired ? 'text-danger' : 'text-sub'}`}>
            {text}
            {s.hasPassword ? ' · Password' : ''}
            {s.live ? ' · Updates with folder' : s.kind === 'folder' ? ' · Snapshot' : ''}
          </div>
        </div>
        <button
          className="icon-btn"
          aria-label="Copy link"
          title="Copy link"
          onClick={() => void copyLink(s)}
        >
          <Icon name="copy" size={20} />
        </button>
        <button
          className="icon-btn"
          aria-label="Change expiry"
          title="Change expiry"
          onClick={() => setEditing((e) => !e)}
        >
          <Icon name="edit" size={20} />
        </button>
        <button
          className="icon-btn !text-danger"
          aria-label="Delete link"
          title="Delete link"
          onClick={() => void remove()}
        >
          <Icon name="trash" size={20} />
        </button>
      </div>
      {editing && (
        <div className="mt-3 flex flex-col gap-2">
          <ExpiryPicker value={exp} onChange={setExp} />
          <div className="flex justify-end gap-2">
            <button className="btn btn-text" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
              Save
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Create and manage the links of one file or folder. */
export function ShareDialog({
  kind,
  id,
  name,
  selection,
  onClose,
}: {
  kind: 'file' | 'folder' | 'selection';
  id: string | null;
  name: string;
  selection?: ShareSelection;
  onClose: () => void;
}) {
  const all = useShares((s) => s.shares);
  const links = useMemo(() => (id === null ? [] : all.filter((x) => x.targetId === id)), [all, id]);
  const [title, setTitle] = useState('');
  const loaded = useShares((s) => s.loaded);
  const [exp, setExp] = useState<ExpiryValue>(defaultExpiry());
  const [live, setLive] = useState(false);
  const [usePw, setUsePw] = useState(false);
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loaded) void loadShares().catch(() => undefined);
  }, [loaded]);

  const create = async () => {
    setError('');
    setBusy(true);
    try {
      const expiresAt = resolveExpiry(exp);
      if (usePw && pw.length < MIN_LINK_PASSWORD)
        throw new Error(`Use at least ${MIN_LINK_PASSWORD} characters for the password.`);
      const s = await createShare({
        kind,
        targetId: id,
        selection,
        title,
        expiresAt,
        password: usePw ? pw : null,
        live: kind === 'folder' && live,
      });
      await copyLink(s);
      setPw('');
      setUsePw(false);
      setLive(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Share “${name.length > 28 ? `${name.slice(0, 27)}…` : name}”`}
      onClose={onClose}
      wide
    >
      <div className="min-h-0 flex-1 overflow-auto">
        {links.length > 0 && (
          <section className="mb-5">
            <h3 className="mb-2 text-sm font-semibold text-sub">Links ({links.length})</h3>
            <ul className="flex flex-col gap-2">
              {links.map((s) => (
                <LinkRow key={s.id} s={s} />
              ))}
            </ul>
          </section>
        )}

        <section>
          <h3 className="mb-2 text-sm font-semibold text-sub">
            {links.length ? 'Create another link' : 'Create a link'}
          </h3>
          <p className="mb-3 text-sm text-sub">
            Anyone with the link can view
            {kind === 'file'
              ? ' this file'
              : kind === 'folder'
                ? ' the files in this folder'
                : ' the selected files'}
            . It is decrypted in their browser; the key is never sent to the server.
          </p>
          {kind === 'folder' && (
            <fieldset className="mb-3 flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Which files</legend>
              {(
                [
                  [
                    false,
                    'Only the files in it now',
                    'A snapshot. Files you add later are not shown.',
                  ],
                  [
                    true,
                    'Also files added later',
                    'New files appear on the link while TeleVault is open on one of your devices.',
                  ],
                ] as const
              ).map(([v, title, hint]) => (
                <label
                  key={title}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl p-3 ${live === v ? 'bg-accentsoft' : 'bg-fill'}`}
                >
                  <input
                    type="radio"
                    name="share-scope"
                    className="mt-1 size-4 accent-[var(--accent)]"
                    checked={live === v}
                    onChange={() => setLive(v)}
                  />
                  <span>
                    <span className="block text-[15px]">{title}</span>
                    <span className="block text-sm text-sub">{hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {kind === 'selection' && (
            <label className="mb-3 block">
              <span className="mb-1 block text-sm font-medium">Link title</span>
              <input
                className="input"
                value={title}
                maxLength={80}
                placeholder={name}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          )}
          <ExpiryPicker value={exp} onChange={setExp} />
          <label className="mt-3 flex items-center gap-3 text-[15px]">
            <input
              type="checkbox"
              className="size-5 accent-[var(--accent)]"
              checked={usePw}
              onChange={(e) => setUsePw(e.target.checked)}
            />
            Require a password
          </label>
          {usePw && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type={show ? 'text' : 'password'}
                aria-label="Link password"
                placeholder="Link password"
                autoComplete="new-password"
                className="h-12 min-w-0 flex-1 rounded-xl bg-fill px-3 text-[15px]"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
              />
              <button className="btn btn-text" onClick={() => setShow((v) => !v)}>
                {show ? 'Hide' : 'Show'}
              </button>
            </div>
          )}
          {error && <p className="error mt-2">{error}</p>}
        </section>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn btn-text" onClick={onClose}>
          Done
        </button>
        <button className="btn btn-primary" disabled={busy} onClick={() => void create()}>
          <Icon name="link" size={20} /> {busy ? 'Creating…' : 'Create link'}
        </button>
      </div>
    </Modal>
  );
}

/** The share dialog for whatever is chosen: one file or folder, or several items at once. */
export function ShareFor({ target, onClose }: { target: Entry | Entry[]; onClose: () => void }) {
  if (!Array.isArray(target))
    return (
      <ShareDialog
        kind={target.kind}
        id={target.item.id}
        name={target.item.name}
        onClose={onClose}
      />
    );
  const selection: ShareSelection = {
    fileIds: target.filter((e) => e.kind === 'file').map((e) => e.item.id),
    folderIds: target.filter((e) => e.kind === 'folder').map((e) => e.item.id),
  };
  return (
    <ShareDialog
      kind="selection"
      id={null}
      name={`${target.length} items`}
      selection={selection}
      onClose={onClose}
    />
  );
}
