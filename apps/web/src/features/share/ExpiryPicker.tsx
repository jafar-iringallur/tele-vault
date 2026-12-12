import { DEFAULT_EXPIRY, EXPIRY_LABEL, expiryAt, type ExpiryChoice } from '../../lib/share';

export interface ExpiryValue {
  choice: ExpiryChoice;
  date: string;
}
export const defaultExpiry = (): ExpiryValue => ({ choice: DEFAULT_EXPIRY, date: '' });

/** Unix seconds (or null for never) for the picked value; throws a readable error if incomplete. */
export const resolveExpiry = (v: ExpiryValue): number | null => {
  const at = expiryAt(v.choice, v.date);
  if (at !== null && at * 1000 <= Date.now()) throw new Error('Pick a date in the future.');
  return at;
};

const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function ExpiryPicker({
  value,
  onChange,
}: {
  value: ExpiryValue;
  onChange: (v: ExpiryValue) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <select
        aria-label="Link expires"
        className="h-12 w-full rounded-xl bg-fill px-3 text-[15px]"
        value={value.choice}
        onChange={(e) => {
          const choice = e.target.value as ExpiryChoice;
          onChange({ choice, date: choice === 'custom' && !value.date ? tomorrow() : value.date });
        }}
      >
        {(Object.keys(EXPIRY_LABEL) as ExpiryChoice[]).map((k) => (
          <option key={k} value={k}>
            {EXPIRY_LABEL[k]}
          </option>
        ))}
      </select>
      {value.choice === 'custom' && (
        <input
          type="date"
          aria-label="Expiry date"
          min={tomorrow()}
          className="h-12 w-full rounded-xl bg-fill px-3 text-[15px]"
          value={value.date}
          onChange={(e) => onChange({ ...value, date: e.target.value })}
        />
      )}
    </div>
  );
}
