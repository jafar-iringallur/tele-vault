import { Icon } from './icons';
import { useTheme, type ThemeMode } from '../lib/theme';

const MODES: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export function ThemePicker() {
  const mode = useTheme((s) => s.mode);
  const set = useTheme((s) => s.set);
  return (
    <div role="radiogroup" aria-label="Appearance" className="flex rounded-xl bg-fill p-1">
      {MODES.map((m) => (
        <button
          key={m.id}
          role="radio"
          aria-checked={mode === m.id}
          onClick={() => set(m.id)}
          className={`flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-medium ${mode === m.id ? 'bg-paper shadow-sm' : 'text-sub'}`}
        >
          {m.id === 'light' && <Icon name="sun" size={16} />}
          {m.id === 'dark' && <Icon name="moon" size={16} />}
          {m.label}
        </button>
      ))}
    </div>
  );
}
