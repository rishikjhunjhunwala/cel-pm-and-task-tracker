import {
  BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip,
  type ChartConfiguration,
} from 'chart.js';
import { useEffect, useRef } from 'react';

// Only what the dashboard uses is registered (keeps the bundle small; no CDN).
Chart.register(BarController, BarElement, LineController, LineElement, PointElement, CategoryScale, LinearScale, Legend, Tooltip);
Chart.defaults.font.family = "'Inter Variable', Inter, system-ui, sans-serif";
Chart.defaults.color = '#1c1c1c';

/** A Chart.js chart on a canvas. `label` is the accessible description (the data is also listed in text beside it). */
export function ChartCanvas({ config, label, height = 260 }: { config: ChartConfiguration; label: string; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(config);
  const latest = useRef(config);
  latest.current = config;
  useEffect(() => {
    const chart = new Chart(ref.current!, { ...latest.current, options: { responsive: true, maintainAspectRatio: false, ...latest.current.options } });
    return () => chart.destroy();
  }, [key]);
  return (
    <div className="chart-box" style={{ height }}>
      <canvas ref={ref} role="img" aria-label={label} />
    </div>
  );
}
