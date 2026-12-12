import { useSyncExternalStore } from 'react';

const Q = '(max-width: 767px)';
const sub = (cb: () => void) => {
  const m = window.matchMedia(Q);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};

/** Phones get a separate UI (tabs, sheets, gestures), not a squeezed desktop layout. */
export const useIsMobile = () => useSyncExternalStore(sub, () => window.matchMedia(Q).matches);
