import { useCallback, useEffect, useRef, useState } from 'react';
import { FileIcon, Icon } from '../../components/icons';
import type { DFile } from '../../lib/drive/store';
import { formatBytes } from '../../lib/format';
import { PREVIEW_MAX_BYTES, isPreviewable, openPreview, prefetch } from '../../lib/preview';
import { downloadToDevice } from '../../lib/transfers';

/** Full-screen viewer with previous/next (keys, buttons, swipe), like Google Drive. */
export function Preview({
  files,
  id,
  onChange,
  onClose,
}: {
  files: DFile[];
  id: string;
  onChange: (id: string) => void;
  onClose: () => void;
}) {
  const index = files.findIndex((f) => f.id === id);
  const file = files[index];
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const [zoom, setZoom] = useState(1);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const go = useCallback(
    (delta: number) => {
      const next = files[index + delta];
      if (!next) return;
      setDir(delta > 0 ? 'next' : 'prev');
      setZoom(1);
      onChange(next.id);
    },
    [files, index, onChange],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  // Warm the neighbours so sliding feels instant.
  useEffect(() => {
    const t = setTimeout(() => {
      for (const n of [files[index + 1], files[index - 1]]) if (n) prefetch(n);
    }, 400);
    return () => clearTimeout(t);
  }, [files, index]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (!file) return null;
  const isImage = file.kind === 'image';

  return (
    <div
      className="fade-in fixed inset-0 z-50 flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview of ${file.name}`}
    >
      <div className="flex h-16 flex-none items-center gap-2 px-2 sm:px-4">
        <button
          className="icon-btn !text-white hover:!bg-white/15"
          aria-label="Close preview"
          onClick={onClose}
        >
          <Icon name="back" />
        </button>
        <span className="hidden sm:block">
          <FileIcon kind={file.kind} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base">{file.name}</div>
          <div className="text-xs text-white/60">
            {index + 1} of {files.length} · {formatBytes(file.sizePlain)}
          </div>
        </div>
        {isImage && (
          <>
            <button
              className="icon-btn !text-white hover:!bg-white/15"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(1, z - 0.5))}
              disabled={zoom <= 1}
            >
              <Icon name="zoomOut" />
            </button>
            <button
              className="icon-btn !text-white hover:!bg-white/15"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(4, z + 0.5))}
            >
              <Icon name="zoomIn" />
            </button>
          </>
        )}
        <button
          className="icon-btn !text-white hover:!bg-white/15"
          aria-label="Download"
          title="Download"
          onClick={() => void downloadToDevice(file)}
        >
          <Icon name="download" />
        </button>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center"
        onClick={(e) => e.target === e.currentTarget && onClose()}
        onTouchStart={(e) => {
          const t = e.touches[0]!;
          touch.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          const s = touch.current;
          const t = e.changedTouches[0]!;
          touch.current = null;
          if (!s || zoom > 1) return;
          const dx = t.clientX - s.x;
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(t.clientY - s.y) * 1.5)
            go(dx < 0 ? 1 : -1);
        }}
      >
        <div
          key={file.id}
          className={`${dir === 'next' ? 'slide-next' : 'slide-prev'} flex h-full w-full items-center justify-center overflow-auto px-4 sm:px-20`}
          onClick={(e) => e.target === e.currentTarget && onClose()}
        >
          <PreviewContent
            file={file}
            zoom={zoom}
            onZoomToggle={() => setZoom((z) => (z > 1 ? 1 : 2))}
          />
        </div>

        {index > 0 && (
          <button
            className="absolute top-1/2 left-2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 sm:left-4"
            aria-label="Previous file"
            onClick={() => go(-1)}
          >
            <Icon name="left" size={28} />
          </button>
        )}
        {index < files.length - 1 && (
          <button
            className="absolute top-1/2 right-2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 sm:right-4"
            aria-label="Next file"
            onClick={() => go(1)}
          >
            <Icon name="right" size={28} />
          </button>
        )}
      </div>
    </div>
  );
}

export function PreviewContent({
  file,
  zoom,
  onZoomToggle,
}: {
  file: DFile;
  zoom: number;
  onZoomToggle: () => void;
}) {
  const [url, setUrl] = useState<string | null>(file.demoUrl ?? null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(0);
  const [text, setText] = useState<string | null>(null);
  const tooBig = file.sizePlain > PREVIEW_MAX_BYTES;
  const can = isPreviewable(file) && !tooBig;
  const demo = Boolean(file.demoUrl);

  useEffect(() => {
    if (!can || demo) return;
    let alive = true;
    const { promise, release } = openPreview(file, (d) => alive && setDone(d));
    promise
      .then((u) => alive && setUrl(u))
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : 'Could not load this file.');
      });
    return () => {
      alive = false;
      release();
    };
  }, [file, can, demo]);

  useEffect(() => {
    if (!url || file.kind !== 'text') return;
    let alive = true;
    void fetch(url)
      .then((r) => r.text())
      .then((t) => alive && setText(t.slice(0, 500_000)));
    return () => {
      alive = false;
    };
  }, [url, file.kind]);

  if (!can) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <FileIcon kind={file.kind} size={96} />
        <div className="text-lg">
          {tooBig ? 'This file is too large to preview' : 'No preview available'}
        </div>
        <button className="btn btn-primary" onClick={() => void downloadToDevice(file)}>
          <Icon name="download" size={20} /> Download
        </button>
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="text-lg">Could not load the preview</div>
        <div className="text-sm text-white/60">{error}</div>
      </div>
    );
  }
  if (!url) {
    const pct = file.sizePlain ? Math.min(99, Math.round((done / file.sizePlain) * 100)) : 0;
    return (
      <div className="flex flex-col items-center gap-3" role="status">
        <div className="spinner" />
        <div className="text-sm text-white/70">Decrypting… {pct}%</div>
      </div>
    );
  }
  switch (file.kind) {
    case 'image':
      return (
        <img
          src={url}
          alt={file.name}
          draggable={false}
          onDoubleClick={onZoomToggle}
          style={{ transform: `scale(${zoom})`, cursor: zoom > 1 ? 'zoom-out' : 'zoom-in' }}
          className="max-h-full max-w-full object-contain transition-transform duration-200 select-none"
          onClick={onZoomToggle}
        />
      );
    case 'video':
      return <video src={url} controls autoPlay className="max-h-full max-w-full rounded" />;
    case 'audio':
      return (
        <div className="flex flex-col items-center gap-6">
          <FileIcon kind="audio" size={96} />
          <audio src={url} controls autoPlay />
        </div>
      );
    case 'pdf':
      return (
        <iframe src={url} title={file.name} className="h-full w-full max-w-5xl rounded bg-white" />
      );
    default:
      return (
        <pre className="max-h-full w-full max-w-4xl overflow-auto rounded bg-white p-6 text-sm whitespace-pre-wrap text-ink">
          {text ?? 'Loading…'}
        </pre>
      );
  }
}
