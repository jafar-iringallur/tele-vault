import { create } from 'zustand';

export type SortMode = 'newest' | 'oldest' | 'name' | 'size';

interface UiState {
  sort: SortMode;
  query: string;
  drawerOpen: boolean;
  setSort: (s: SortMode) => void;
  setQuery: (q: string) => void;
  setDrawerOpen: (o: boolean) => void;
}

export const useUi = create<UiState>((set) => ({
  sort: 'newest',
  query: '',
  drawerOpen: false,
  setSort: (sort) => set({ sort }),
  setQuery: (query) => set({ query }),
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
}));

export const SORT_LABEL: Record<SortMode, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name: 'Name',
  size: 'Largest first',
};
