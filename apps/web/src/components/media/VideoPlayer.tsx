import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PREFS = 'tv-player';
const HIDE_AFTER = 2800;

const fmt = (t: number) => {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
};

function loadPrefs(): { volume: number; muted: boolean; rate: number } {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Record<string, unknown>;
    return {
      volume: typeof p.volume === 'number' ? Math.min(1, Math.max(0, p.volume)) : 1,
      muted: p.muted === true,
      rate: typeof p.rate === 'number' && RATES.includes(p.rate) ? p.rate : 1,
    };
  } catch {
    return { volume: 1, muted: false, rate: 1 };
  }
}

type Fs = HTMLElement & { webkitRequestFullscreen?: () => void };
type FsVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

/**
 * Video player with its own controls: play/pause, seek bar with buffered range, skip 10 s,
 * volume, playback speed, fullscreen and keyboard shortcuts. Double-tap the left or right half
 * on a phone to skip. `src` may be a streaming URL (plays while downloading) or a blob URL.
 */
export function VideoPlayer({
  src,
  poster,
  mobile,
  onTap,
  onDownload,
  keyboard = true,
  onFail,
}: {
  src: string;
  poster?: string | null;
  mobile?: boolean;
  /** Tap on the picture (phones): lets the viewer show or hide its own top bar. */
  onTap?: () => void;
  onDownload?: () => void;
  keyboard?: boolean;
  /** Called when the source fails to load (so the caller can fall back to a full download). */
  onFail?: () => boolean | void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const prefs = useRef(loadPrefs());
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(prefs.current.volume);
  const [muted, setMuted] = useState(prefs.current.muted);
  const [rate, setRate] = useState(prefs.current.rate);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [fs, setFs] = useState(false);
  const [rateMenu, setRateMenu] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [flash, setFlash] = useState<{ side: 'l' | 'r' | 'c'; key: number } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>();
  const lastTap = useRef<{ t: number; x: number } | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>();
  const scrubbing = useRef(false);

  const poke = useCallback(() => {
    setShowUi(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (video.current && !video.current.paused && !scrubbing.current) {
        setShowUi(false);
        setRateMenu(false);
      }
    }, HIDE_AFTER);
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.volume = prefs.current.volume;
    v.muted = prefs.current.muted;
    v.playbackRate = prefs.current.rate;
    return () => {
      clearTimeout(hideTimer.current);
      clearTimeout(tapTimer.current);
    };
  }, []);

  const save = (patch: Partial<{ volume: number; muted: boolean; rate: number }>) => {
    prefs.current = { ...prefs.current, ...patch };
    try {
      localStorage.setItem(PREFS, JSON.stringify(prefs.current));
    } catch {
      /* ignore */
    }
  };

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused || v.ended) void v.play().catch(() => undefined);
    else v.pause();
  }, []);

  const seekBy = useCallback(
    (d: number, side?: 'l' | 'r') => {
      const v = video.current;
      if (!v) return;
      v.currentTime = Math.min(v.duration || Infinity, Math.max(0, v.currentTime + d));
      if (side) setFlash({ side, key: Date.now() });
      poke();
    },
    [poke],
  );

  const setVol = (x: number) => {
    const v = video.current!;
    v.volume = x;
    v.muted = x === 0;
    setVolume(x);
    setMuted(x === 0);
    save({ volume: x, muted: x === 0 });
  };
  const toggleMute = useCallback(() => {
    const v = video.current!;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.5;
    setMuted(v.muted);
    setVolume(v.volume);
    save({ muted: v.muted, volume: v.volume });
  }, []);

  const chooseRate = (r: number) => {
    video.current!.playbackRate = r;
    setRate(r);
    save({ rate: r });
    setRateMenu(false);
  };

  const toggleFs = useCallback(() => {
    const el = root.current as Fs | null;
    const v = video.current as FsVideo | null;
    if (!el || !v) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el.requestFullscreen) void el.requestFullscreen().catch(() => undefined);
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else v.webkitEnterFullscreen?.(); // iPhone Safari: native fullscreen for the video only
  }, []);

  useEffect(() => {
    const on = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // Keyboard. Left/right stay with the viewer (previous / next file), so seeking uses J and L.
  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      const v = video.current;
      if (!v) return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') toggle();
      else if (k === 'j') seekBy(-10, 'l');
      else if (k === 'l') seekBy(10, 'r');
      else if (k === 'm') toggleMute();
      else if (k === 'f') toggleFs();
      else if (k === 'arrowup') setVol(Math.min(1, v.volume + 0.1));
      else if (k === 'arrowdown') setVol(Math.max(0, v.volume - 0.1));
      else if (k === '>' || k === '.')
        chooseRate(RATES[Math.min(RATES.length - 1, RATES.indexOf(rate) + 1)]!);
      else if (k === '<' || k === ',') chooseRate(RATES[Math.max(0, RATES.indexOf(rate) - 1)]!);
      else if (/^[0-9]$/.test(k) && v.duration) v.currentTime = (v.duration * Number(k)) / 10;
      else return;
      e.preventDefault();
      poke();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- seek bar ----------------------------------------------------------------------------
  const timeAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return { f, t: f * (duration || 0), x: f * r.width };
  };
  const onBarDown = (e: React.PointerEvent) => {
    if (!duration) return;
    e.stopPropagation();
    bar.current!.setPointerCapture(e.pointerId);
    scrubbing.current = true;
    setScrub(timeAt(e.clientX).t);
  };
  const onBarMove = (e: React.PointerEvent) => {
    const a = timeAt(e.clientX);
    if (scrubbing.current) setScrub(a.t);
    else setHover({ x: a.x, t: a.t });
  };
  const onBarUp = (e: React.PointerEvent) => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    video.current!.currentTime = timeAt(e.clientX).t;
    setScrub(null);
    poke();
  };

  // ---- picture taps --------------------------------------------------------------------------
  const onPicture = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') {
      toggle();
      poke();
      return;
    }
    const r = root.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const prev = lastTap.current;
    if (prev && Date.now() - prev.t < 300) {
      clearTimeout(tapTimer.current);
      lastTap.current = null;
      const side = x < r.width / 2 ? 'l' : 'r';
      seekBy(side === 'l' ? -10 : 10, side);
      return;
    }
    lastTap.current = { t: Date.now(), x };
    clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => {
      lastTap.current = null;
      if (showUi && playing) setShowUi(false);
      else poke();
      onTap?.();
    }, 280);
  };

  const shown = scrub ?? time;
  const pct = duration ? (shown / duration) * 100 : 0;
  const bufPct = duration ? (buffered / duration) * 100 : 0;
  const ui = showUi || !playing || scrub !== null || rateMenu;

  if (error) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-white">
        <Icon name="video" size={64} className="text-white/60" />
        <div className="text-lg">This video can’t be played in your browser</div>
        <div className="max-w-sm text-sm text-white/60">
          The format or codec isn’t supported here. You can still download the original file.
        </div>
        {onDownload && (
          <button className="btn btn-primary" onClick={onDownload}>
            <Icon name="download" size={20} /> Download
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={root}
      className="relative flex h-full w-full touch-manipulation items-center justify-center overflow-hidden bg-black text-white select-none"
      onPointerMove={(e) => e.pointerType === 'mouse' && poke()}
      data-no-swipe
    >
      <video
        ref={video}
        src={src}
        poster={poster ?? undefined}
        autoPlay
        playsInline
        preload="auto"
        className="max-h-full max-w-full"
        onPlay={() => {
          setPlaying(true);
          poke();
        }}
        onPause={() => {
          setPlaying(false);
          setShowUi(true);
        }}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onPlaying={() => setWaiting(false)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onProgress={(e) => {
          const v = e.currentTarget;
          const n = v.buffered.length;
          if (n) setBuffered(v.buffered.end(n - 1));
        }}
        onError={() => {
          if (onFail?.() !== true) setError(true);
        }}
        onClick={undefined}
      />
      {/* Tap target over the picture */}
      <div className="absolute inset-0" onPointerUp={onPicture} />

      {flash && (
        <div
          key={flash.key}
          className={`pointer-events-none absolute top-1/2 grid -translate-y-1/2 place-items-center rounded-full bg-white/20 px-5 py-4 text-sm font-semibold backdrop-blur ${flash.side === 'l' ? 'left-[12%]' : 'right-[12%]'} fade-in`}
          onAnimationEnd={() => setFlash(null)}
        >
          {flash.side === 'l' ? '− 10 s' : '+ 10 s'}
        </div>
      )}

      {waiting && !error && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center" role="status">
          <div className="spinner" />
        </div>
      )}

      {!playing && !waiting && (
        <button
          className="absolute top-1/2 left-1/2 grid size-[72px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur hover:bg-black/70"
          aria-label="Play"
          onClick={toggle}
        >
          <Icon name="play" size={40} />
        </button>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pt-10 pb-2 transition-opacity duration-200 sm:px-5 ${mobile ? 'safe-bottom' : ''} ${ui ? '' : 'pointer-events-none opacity-0'}`}
        onPointerUp={(e) => e.stopPropagation()}
      >
        {/* seek bar */}
        <div
          ref={bar}
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(shown)}
          aria-valuetext={`${fmt(shown)} of ${fmt(duration)}`}
          className="group relative flex h-6 cursor-pointer items-center"
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') seekBy(-5);
            else if (e.key === 'ArrowRight') seekBy(5);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div className="relative h-1 w-full rounded-full bg-white/25 transition-[height] group-hover:h-1.5">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-white/35"
              style={{ width: `${bufPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]"
              style={{ width: `${pct}%` }}
            />
            <div
              className={`absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--accent)] shadow transition-transform ${scrub !== null ? 'scale-125' : 'scale-0 group-hover:scale-100'} ${mobile ? '!scale-100' : ''}`}
              style={{ left: `${pct}%` }}
            />
          </div>
          {hover && scrub === null && !mobile && (
            <div
              className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/80 px-2 py-0.5 text-xs"
              style={{ left: hover.x }}
            >
              {fmt(hover.t)}
            </div>
          )}
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1">
          <CtlButton label={playing ? 'Pause' : 'Play'} onClick={toggle}>
            <Icon name={playing ? 'pause' : 'play'} size={26} />
          </CtlButton>
          <CtlButton label="Back 10 seconds" onClick={() => seekBy(-10, 'l')}>
            <span className="relative grid place-items-center">
              <Icon name="replay" size={26} />
              <span className="absolute text-[8px] leading-none font-bold">10</span>
            </span>
          </CtlButton>
          <CtlButton label="Forward 10 seconds" onClick={() => seekBy(10, 'r')}>
            <span className="relative grid -scale-x-100 place-items-center">
              <Icon name="replay" size={26} />
              <span className="absolute -scale-x-100 text-[8px] leading-none font-bold">10</span>
            </span>
          </CtlButton>
          {!mobile && (
            <div className="group/vol flex items-center">
              <CtlButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
                <Icon name={muted || volume === 0 ? 'volumeOff' : 'volumeUp'} size={24} />
              </CtlButton>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => setVol(Number(e.target.value))}
                className="h-1 w-0 cursor-pointer accent-[var(--accent)] opacity-0 transition-all group-focus-within/vol:w-20 group-focus-within/vol:opacity-100 group-hover/vol:w-20 group-hover/vol:opacity-100"
              />
            </div>
          )}
          <span className="ml-2 text-xs tabular-nums text-white/85 sm:text-sm">
            {fmt(shown)} / {fmt(duration)}
          </span>
          <span className="flex-1" />
          {mobile && (
            <CtlButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
              <Icon name={muted || volume === 0 ? 'volumeOff' : 'volumeUp'} size={24} />
            </CtlButton>
          )}
          <div className="relative">
            <CtlButton label="Playback speed" onClick={() => setRateMenu((o) => !o)}>
              <span className="flex items-center gap-1 text-sm font-semibold">
                <Icon name="speed" size={22} />
                {rate !== 1 && <span>{rate}×</span>}
              </span>
            </CtlButton>
            {rateMenu && (
              <div
                role="menu"
                className="pop absolute right-0 bottom-12 w-32 rounded-2xl bg-neutral-900/95 py-2 shadow-xl backdrop-blur"
              >
                {RATES.map((r) => (
                  <button
                    key={r}
                    role="menuitemradio"
                    aria-checked={r === rate}
                    onClick={() => chooseRate(r)}
                    className="flex h-10 w-full items-center justify-between px-4 text-sm hover:bg-white/10"
                  >
                    {r === 1 ? 'Normal' : `${r}×`}
                    {r === rate && <Icon name="check" size={18} className="text-[var(--accent)]" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <CtlButton label={fs ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFs}>
            <Icon name={fs ? 'fullscreenExit' : 'fullscreen'} size={24} />
          </CtlButton>
        </div>
      </div>
    </div>
  );
}

function CtlButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid h-11 min-w-11 place-items-center rounded-full px-1 text-white hover:bg-white/15 active:bg-white/25"
    >
      {children}
    </button>
  );
}
