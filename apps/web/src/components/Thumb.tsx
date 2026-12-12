import { useEffect, useRef, useState } from 'react';
import type { DFile } from '../lib/drive/store';
import { requestThumb } from '../lib/preview';
import { FileIcon } from './icons';

/** Decrypted thumbnail for an image or video, loaded only when scrolled into view. */
export function Thumb({ file }: { file: DFile }) {
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(file.demoUrl ?? null);
  const [state, setState] = useState<'idle' | 'loading' | 'done'>(file.demoUrl ? 'done' : 'idle');

  useEffect(() => {
    if (file.demoUrl || (file.kind !== 'image' && file.kind !== 'video') || !box.current) return;
    let cancel: (() => void) | undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        io.disconnect();
        setState('loading');
        cancel = requestThumb(file, (u) => {
          setUrl(u);
          setState('done');
        });
      },
      { rootMargin: '300px' },
    );
    io.observe(box.current);
    return () => {
      io.disconnect();
      cancel?.();
    };
  }, [file]);

  return (
    <div ref={box} className="flex h-full w-full items-center justify-center">
      {url ? (
        <img src={url} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : state === 'loading' ? (
        <div className="spinner dark" />
      ) : (
        <FileIcon kind={file.kind} size={40} />
      )}
    </div>
  );
}
