import { useId } from 'react';

/** Date input limited to a window (`min`..`max`), with a hint and an inline error. */
export function WindowDatePicker({ label, value, onChange, min, max, hint, error }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  hint?: string;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="date" value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} />
      {hint && <p className="muted small">{hint}</p>}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
