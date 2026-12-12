import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';

type Dialog =
  | {
      kind: 'text';
      title: string;
      label: string;
      initial: string;
      confirm: string;
      secret: boolean;
      note?: string;
      resolve: (v: string | null) => void;
    }
  | {
      kind: 'confirm';
      title: string;
      message: string;
      confirm: string;
      danger: boolean;
      cancel: string;
      resolve: (v: boolean) => void;
    };

const useDialog = create<{ current: Dialog | null }>(() => ({ current: null }));

export const askText = (o: {
  title: string;
  label: string;
  initial?: string;
  confirm?: string;
  /** Hide what is typed (password prompts). */
  secret?: boolean;
  note?: string;
}): Promise<string | null> =>
  new Promise((resolve) =>
    useDialog.setState({
      current: {
        kind: 'text',
        title: o.title,
        label: o.label,
        initial: o.initial ?? '',
        confirm: o.confirm ?? 'OK',
        secret: o.secret ?? false,
        note: o.note,
        resolve,
      },
    }),
  );

export const askConfirm = (o: {
  title: string;
  message: string;
  confirm?: string;
  cancel?: string;
  danger?: boolean;
}): Promise<boolean> =>
  new Promise((resolve) =>
    useDialog.setState({
      current: {
        kind: 'confirm',
        title: o.title,
        message: o.message,
        confirm: o.confirm ?? 'OK',
        cancel: o.cancel ?? 'Cancel',
        danger: o.danger ?? false,
        resolve,
      },
    }),
  );

/** A centred modal with a scrim and Escape to close. */
export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fade-in fixed inset-0 z-[60] flex items-center justify-center bg-[var(--scrim)] p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`pop flex max-h-[85vh] w-full flex-col rounded-3xl bg-paper p-6 shadow-[var(--shadow-paper)] ${wide ? 'max-w-lg' : 'max-w-sm'}`}
      >
        <h2 className="mb-4 text-xl font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function DialogHost() {
  const d = useDialog((s) => s.current);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (d?.kind === 'text') {
      setText(d.initial);
      setTimeout(() => {
        input.current?.focus();
        if (d.secret) return;
        const dot = d.initial.lastIndexOf('.');
        input.current?.setSelectionRange(0, dot > 0 ? dot : d.initial.length);
      }, 30);
    }
  }, [d]);

  if (!d) return null;
  const close = (v: string | boolean | null) => {
    useDialog.setState({ current: null });
    (d.resolve as (x: unknown) => void)(v);
  };

  if (d.kind === 'text') {
    return (
      <Modal title={d.title} onClose={() => close(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (d.secret ? text : text.trim()) close(d.secret ? text : text.trim());
          }}
        >
          <label className="field">
            <input
              ref={input}
              type={d.secret ? 'password' : 'text'}
              autoComplete={d.secret ? 'current-password' : 'off'}
              value={text}
              placeholder=" "
              onChange={(e) => setText(e.target.value)}
              aria-label={d.label}
            />
            <span>{d.label}</span>
          </label>
          {d.note && <p className="mt-2 text-sm text-sub">{d.note}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" className="btn btn-text" onClick={() => close(null)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-text font-semibold"
              disabled={!(d.secret ? text : text.trim())}
            >
              {d.confirm}
            </button>
          </div>
        </form>
      </Modal>
    );
  }
  return (
    <Modal title={d.title} onClose={() => close(false)}>
      <p className="text-sub text-[15px] leading-6">{d.message}</p>
      <div className="mt-6 flex justify-end gap-2">
        <button className="btn btn-text" onClick={() => close(false)}>
          {d.cancel}
        </button>
        <button
          className={`btn btn-text font-semibold ${d.danger ? 'btn-danger' : ''}`}
          onClick={() => close(true)}
          autoFocus
        >
          {d.confirm}
        </button>
      </div>
    </Modal>
  );
}
