export interface Chip {
  key: string;
  label: string;
  count: number;
}

export function Chips({ chips, active, onPick }: { chips: Chip[]; active: string; onPick: (key: string) => void }) {
  return (
    <div className="chips" role="group" aria-label="Filter">
      {chips.map((c) => (
        <button key={c.key} className={`chip${c.key === active ? ' on' : ''}`} aria-pressed={c.key === active} onClick={() => onPick(c.key)}>
          {c.label} <b>{c.count}</b>
        </button>
      ))}
    </div>
  );
}
