import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';

export interface ZoomHandle {
  zoomIn(): void;
  zoomOut(): void;
  reset(): void;
}

const MIN = 1;
const MAX = 8;
const DOUBLE_TAP_SCALE = 2.5;

/**
 * Image with touch pinch-zoom and pan, double-tap/double-click zoom, mouse-wheel / trackpad zoom
 * and drag-to-pan when zoomed. At scale 1 the image is "contained" in its box and gestures fall
 * through to the parent (swipe between files). All motion is applied straight to the DOM so it
 * stays smooth, and React is only told about the coarse "zoomed or not" state.
 */
export const ZoomableImage = forwardRef<
  ZoomHandle,
  {
    src: string;
    alt: string;
    /** Called with the current scale whenever it changes. */
    onScale?: (scale: number) => void;
    /** A single tap or click that was not a drag or the first half of a double tap. */
    onTap?: () => void;
    blurred?: boolean;
    /** Drawn over the picture and moved and zoomed with it (face boxes). Its box is the picture. */
    overlay?: React.ReactNode;
  }
>(function ZoomableImage({ src, alt, onScale, onTap, blurred, overlay }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const ov = useRef<HTMLDivElement>(null);
  const st = useRef({ s: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startDist: number;
    startScale: number;
    startX: number;
    startY: number;
    cx: number;
    cy: number;
  } | null>(null);
  const tap = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null);
  const lastTap = useRef<{ x: number; y: number; t: number } | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>();
  const kind = useRef<string>('mouse');
  const cb = useRef({ onScale, onTap });
  cb.current = { onScale, onTap };

  const apply = useCallback((animate = false) => {
    const el = img.current;
    if (!el) return;
    const { s, x, y } = st.current;
    el.style.transition = animate ? 'transform 0.22s ease' : 'none';
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s})`;
    const o = ov.current;
    if (o) {
      // The overlay sits exactly on the picture and follows it.
      o.style.left = `${el.offsetLeft}px`;
      o.style.top = `${el.offsetTop}px`;
      o.style.width = `${el.offsetWidth}px`;
      o.style.height = `${el.offsetHeight}px`;
      o.style.transition = el.style.transition;
      o.style.transform = el.style.transform;
      o.style.setProperty('--zs', String(s));
    }
    if (box.current) box.current.style.cursor = s > 1 ? 'grab' : 'zoom-in';
  }, []);

  /** Keep the image from being dragged away from the box. */
  const clamp = useCallback(() => {
    const b = box.current;
    const el = img.current;
    if (!b || !el) return;
    const s = st.current;
    const maxX = Math.max(0, (el.offsetWidth * s.s - b.clientWidth) / 2);
    const maxY = Math.max(0, (el.offsetHeight * s.s - b.clientHeight) / 2);
    s.x = Math.min(maxX, Math.max(-maxX, s.x));
    s.y = Math.min(maxY, Math.max(-maxY, s.y));
  }, []);

  const setScale = useCallback(
    (next: number, cx: number, cy: number, animate = false) => {
      const b = box.current;
      if (!b) return;
      const s = st.current;
      const ns = Math.min(MAX, Math.max(MIN, next));
      // Zoom about the point (cx, cy), measured from the centre of the box.
      const k = ns / s.s;
      s.x = cx - (cx - s.x) * k;
      s.y = cy - (cy - s.y) * k;
      const changed = ns !== s.s;
      s.s = ns;
      if (ns === 1) {
        s.x = 0;
        s.y = 0;
      } else clamp();
      apply(animate);
      if (changed) cb.current.onScale?.(ns);
    },
    [apply, clamp],
  );

  const toCenter = (clientX: number, clientY: number) => {
    const r = box.current!.getBoundingClientRect();
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
  };

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => setScale(st.current.s * 1.5, 0, 0, true),
      zoomOut: () => setScale(st.current.s / 1.5, 0, 0, true),
      reset: () => setScale(1, 0, 0, true),
    }),
    [setScale],
  );

  const toggleZoomAt = (clientX: number, clientY: number) => {
    const c = toCenter(clientX, clientY);
    if (st.current.s > 1.05) setScale(1, 0, 0, true);
    else setScale(DOUBLE_TAP_SCALE, c.x, c.y, true);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    kind.current = e.pointerType;
    box.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    if (pts.length === 1) {
      tap.current = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
      gesture.current = {
        startDist: 0,
        startScale: st.current.s,
        startX: st.current.x,
        startY: st.current.y,
        cx: e.clientX,
        cy: e.clientY,
      };
    } else if (pts.length === 2) {
      tap.current = null;
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      const mid = toCenter((a.x + b.x) / 2, (a.y + b.y) / 2);
      gesture.current = {
        startDist: Math.hypot(a.x - b.x, a.y - b.y),
        startScale: st.current.s,
        startX: st.current.x,
        startY: st.current.y,
        cx: mid.x,
        cy: mid.y,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (pts.length >= 2 && g.startDist > 0) {
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = toCenter((a.x + b.x) / 2, (a.y + b.y) / 2);
      // Scale about the starting focal point, then follow the fingers' midpoint.
      const ns = Math.min(MAX, Math.max(MIN, (g.startScale * dist) / g.startDist));
      const k = ns / g.startScale;
      const s = st.current;
      s.s = ns;
      s.x = g.cx - (g.cx - g.startX) * k + (mid.x - g.cx);
      s.y = g.cy - (g.cy - g.startY) * k + (mid.y - g.cy);
      if (ns === 1) {
        s.x = 0;
        s.y = 0;
      } else clamp();
      apply();
      cb.current.onScale?.(ns);
    } else if (pts.length === 1) {
      const dx = e.clientX - g.cx;
      const dy = e.clientY - g.cy;
      if (tap.current && Math.hypot(dx, dy) > 8) tap.current.moved = true;
      if (st.current.s > 1) {
        st.current.x = g.startX + dx;
        st.current.y = g.startY + dy;
        clamp();
        apply();
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const t = tap.current;
    if (pointers.current.size === 1) {
      // Went from pinch to one finger: carry on panning from where we are.
      const [rest] = [...pointers.current.values()] as [{ x: number; y: number }];
      gesture.current = {
        startDist: 0,
        startScale: st.current.s,
        startX: st.current.x,
        startY: st.current.y,
        cx: rest.x,
        cy: rest.y,
      };
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    tap.current = null;
    if (st.current.s < 1.02) setScale(1, 0, 0, true);
    if (t && !t.moved && kind.current === 'mouse') {
      // A click on the empty area around the picture (desktop): lets the viewer close itself.
      const r = img.current?.getBoundingClientRect();
      const inside =
        r &&
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom;
      if (!inside) cb.current.onTap?.();
      return;
    }
    if (!t || t.moved || Date.now() - t.t > 350) return;

    const prev = lastTap.current;
    if (prev && Date.now() - prev.t < 300 && Math.hypot(prev.x - t.x, prev.y - t.y) < 40) {
      clearTimeout(tapTimer.current);
      lastTap.current = null;
      toggleZoomAt(t.x, t.y);
      return;
    }
    lastTap.current = { x: t.x, y: t.y, t: Date.now() };
    clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => cb.current.onTap?.(), 260);
  };

  // Wheel and trackpad pinch need a non-passive listener to prevent page scrolling.
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = toCenter(e.clientX, e.clientY);
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0035));
      setScale(st.current.s * factor, c.x, c.y);
    };
    b.addEventListener('wheel', onWheel, { passive: false });
    return () => b.removeEventListener('wheel', onWheel);
  }, [setScale]);

  useEffect(() => () => clearTimeout(tapTimer.current), []);

  // Keep the overlay on the picture when the window or the picture's size changes.
  useEffect(() => {
    const b = box.current;
    const el = img.current;
    if (!b || !el || !overlay) return;
    const ro = new ResizeObserver(() => apply());
    ro.observe(b);
    ro.observe(el);
    const onLoad = () => apply();
    el.addEventListener('load', onLoad);
    apply();
    return () => {
      ro.disconnect();
      el.removeEventListener('load', onLoad);
    };
  }, [overlay, apply, src]);

  return (
    <div
      ref={box}
      className="relative flex h-full w-full touch-none items-center justify-center overflow-hidden select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => kind.current === 'mouse' && toggleZoomAt(e.clientX, e.clientY)}
    >
      <img
        ref={img}
        src={src}
        alt={alt}
        draggable={false}
        className={`max-h-full max-w-full object-contain will-change-transform ${blurred ? 'scale-100 blur-[2px]' : ''}`}
      />
      {overlay && (
        <div ref={ov} className="pointer-events-none absolute will-change-transform">
          {overlay}
        </div>
      )}
    </div>
  );
});
