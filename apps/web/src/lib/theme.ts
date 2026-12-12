import { create } from 'zustand';

export type ThemeMode = 'system' | 'light' | 'dark';

const KEY = 'tv-theme';
const read = (): ThemeMode => {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
};

function apply(mode: ThemeMode) {
  const dark =
    mode === 'dark' ||
    (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#000000' : '#ffffff');
}

export const useTheme = create<{ mode: ThemeMode; set: (m: ThemeMode) => void }>((set) => ({
  mode: read(),
  set: (mode) => {
    if (mode === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
    apply(mode);
    set({ mode });
  },
}));

export function initTheme() {
  apply(useTheme.getState().mode);
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => apply(useTheme.getState().mode));
}
