import { forwardRef, useEffect, useState } from 'react';
import { FileIcon, Icon } from '../../components/icons';
import { VideoPlayer } from '../../components/media/VideoPlayer';
import { ZoomableImage, type ZoomHandle } from '../../components/media/ZoomableImage';
import type { DFile } from '../../lib/drive/store';
import { PREVIEW_MAX_BYTES, isPreviewable, openPreview, requestThumb } from '../../lib/preview';
import { registerStream, streamingAvailable } from '../../lib/stream';
import { downloadToDevice } from '../../lib/transfers';

type Source = { url: string | null; pct: number; error: string };

/** Where bytes come from when the file is not in the owner's vault (a shared link). */
export interface Resolver {
  stream: () => { url: string; release: () => void };
  blob: (onProgress: (done: number) => void) => { promise: Promise<string>; release: () => void };
  download: () => void;
}

/**
 * Where a file's bytes come from for viewing. Video and audio stream while they play (service
 * worker); everything else is downloaded and decrypted in full, with progress.
 */
function useSource(file: DFile, enabled: boolean, noStream: boolean, resolver?: Resolver): Source {
  const demo = file.demoUrl ?? null;
  const [state, setState] = useState<Source>({ url: demo, pct: 0, error: '' });

  useEffect(() => {
    if (!enabled || demo) return;
    let alive = true;
    setState({ url: null, pct: 0, error: '' });
    if ((file.kind === 'video' || file.kind === 'audio') && !noStream && streamingAvailable()) {
      const s = resolver ? resolver.stream() : registerStream(file);
      setState({ url: s.url, pct: 0, error: '' });
      return () => {
        alive = false;
        s.release();
      };
    }
    const onDone = (d: number) => {
      if (alive)
        setState((s) => ({
          ...s,
          pct: file.sizePlain ? Math.min(99, Math.round((d / file.sizePlain) * 100)) : 0,
        }));
    };
    const { promise, release } = resolver ? resolver.blob(onDone) : openPreview(file, onDone);
    promise
      .then((u) => alive && setState({ url: u, pct: 100, error: '' }))
      .catch((e: unknown) => {
        if (alive)
          setState({
            url: null,
            pct: 0,
            error: e instanceof Error ? e.message : 'Could not load this file.',
          });
      });
    return () => {
      alive = false;
      release();
    };
  }, [file, enabled, demo, noStream, resolver]);

  return state;
}

function useThumb(file: DFile, off: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (off || file.demoUrl || (file.kind !== 'image' && file.kind !== 'video')) return;
    return requestThumb(file, setUrl);
  }, [file, off]);
  return file.demoUrl ?? url;
}

const Loading = ({ pct }: { pct: number }) => (
  <div className="flex flex-col items-center gap-3" role="status">
    <div className="spinner" />
    <div className="text-sm text-white/70">Loading… {pct}%</div>
  </div>
);

/** Shows one file in the viewer: image (zoomable), video/audio (player), PDF or text. */
export const MediaStage = forwardRef<
  ZoomHandle,
  {
    file: DFile;
    mobile?: boolean;
    onScale?: (s: number) => void;
    onTap?: () => void;
    resolver?: Resolver;
    /** Face boxes and the like, drawn over an image. */
    overlay?: React.ReactNode;
  }
>(function MediaStage({ file, mobile, onScale, onTap, resolver, overlay }, zoomRef) {
  const tooBig =
    file.sizePlain > PREVIEW_MAX_BYTES && file.kind !== 'video' && file.kind !== 'audio';
  const can = isPreviewable(file) && !tooBig;
  const [noStream, setNoStream] = useState(false);
  const src = useSource(file, can, noStream, resolver);
  const thumb = useThumb(file, resolver !== undefined);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    if (!src.url || file.kind !== 'text') return;
    let alive = true;
    void fetch(src.url)
      .then((r) => r.text())
      .then((t) => alive && setText(t.slice(0, 500_000)));
    return () => {
      alive = false;
    };
  }, [src.url, file.kind]);

  if (!can) {
    return (
      <div className="flex flex-col items-center gap-4 p-6 text-center text-white">
        <FileIcon kind={file.kind} size={96} />
        <div className="text-lg">
          {tooBig ? 'This file is too large to preview' : 'No preview available'}
        </div>
        <button
          className="btn btn-primary"
          onClick={() => (resolver ? resolver.download() : void downloadToDevice(file))}
        >
          <Icon name="download" size={20} /> Download
        </button>
      </div>
    );
  }
  if (src.error) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center text-white">
        <div className="text-lg">Could not load this file</div>
        <div className="text-sm text-white/60">{src.error}</div>
      </div>
    );
  }

  switch (file.kind) {
    case 'image': {
      const shown = src.url ?? thumb;
      if (!shown) return <Loading pct={src.pct} />;
      return (
        <div className="relative h-full w-full">
          <ZoomableImage
            ref={zoomRef}
            src={shown}
            alt={file.name}
            blurred={!src.url}
            overlay={overlay}
            onScale={onScale}
            onTap={onTap}
          />
          {!src.url && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-sm text-white backdrop-blur"
            >
              <div className="spinner !size-4 !border-2" />
              Loading… {src.pct}%
            </div>
          )}
        </div>
      );
    }
    case 'video':
      if (!src.url) return <Loading pct={src.pct} />;
      return (
        <VideoPlayer
          key={file.id}
          src={src.url}
          poster={thumb}
          mobile={mobile}
          onTap={onTap}
          onFail={() => {
            if (noStream) return false;
            setNoStream(true); // streaming not working here: download it instead
            return true;
          }}
          onDownload={() => (resolver ? resolver.download() : void downloadToDevice(file))}
        />
      );
    case 'audio':
      if (!src.url) return <Loading pct={src.pct} />;
      return (
        <div className="flex flex-col items-center gap-6 p-6 text-white" data-no-swipe>
          <FileIcon kind="audio" size={96} />
          <div className="max-w-xs text-center text-base break-words">{file.name}</div>
          <audio src={src.url} controls autoPlay className="w-[min(90vw,28rem)]" />
        </div>
      );
    case 'pdf':
      if (!src.url) return <Loading pct={src.pct} />;
      return (
        <iframe
          src={src.url}
          title={file.name}
          className="h-full w-full max-w-5xl rounded bg-white"
          data-no-swipe
        />
      );
    default:
      if (!src.url) return <Loading pct={src.pct} />;
      return (
        <pre
          className="max-h-full w-full max-w-4xl overflow-auto rounded bg-white p-6 text-sm whitespace-pre-wrap text-ink"
          data-no-swipe
        >
          {text ?? 'Loading…'}
        </pre>
      );
  }
});
