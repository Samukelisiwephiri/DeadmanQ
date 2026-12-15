import { useId } from 'react';
import type { Frame } from '@/lib/deadmanq';
export function SignalChart({ frames, selected, onSelect }: { frames: Frame[]; selected: number | null; onSelect: (index: number) => void }) {
  const id = useId();
  const visible = frames.slice(-100);
  const y = (v: number) => 135 - Math.max(-1100, Math.min(1100, v)) / 1100 * 94;
  const x = (i: number) => 52 + i / Math.max(1, visible.length - 1) * 830;
  const trace = (key: 'command' | 'output') => visible.map((f, i) => `${x(i)},${y(f[key])}`).join(' ');
  const chosen = selected === null ? undefined : frames[selected];
  const selectedVisible = chosen ? visible.indexOf(chosen) : -1;
  return <svg className="signal-chart" viewBox="0 0 920 290" role="img" aria-label="Live actuator command and safe output waveform">
    <defs><pattern id={id} width="83" height="47" patternUnits="userSpaceOnUse"><path d="M 83 0 L 0 0 0 47" className="chart-grid" fill="none" /></pattern></defs>
    <rect x="52" y="41" width="830" height="188" fill={`url(#${id})`} />
    {[1000, 500, 0, -500, -1000].map(v => <g key={v}><text x="39" y={y(v) + 4} textAnchor="end" className="chart-label">{v > 0 ? '+' : ''}{v}</text><line x1="52" x2="882" y1={y(v)} y2={y(v)} className={Math.abs(v) === 1000 ? 'chart-limit' : 'chart-grid'} /></g>)}
    <text x="882" y="29" textAnchor="end" className="chart-label">SAFE ENVELOPE ±1,000</text>
    <polyline points={trace('command')} className="chart-command" fill="none" />
    <polyline points={trace('output')} className="chart-output" fill="none" />
    {selectedVisible >= 0 && chosen && <g><line x1={x(selectedVisible)} x2={x(selectedVisible)} y1="41" y2="229" className="chart-cursor" /><circle cx={x(selectedVisible)} cy={y(chosen.output)} r="5" className="chart-point" /></g>}
    {[0, 1, 2, 3, 4, 5].map(i => <text key={i} x={52 + i * 166} y="259" textAnchor="middle" className="chart-label">{((visible[0]?.time ?? 0) / 1000 + i * ((visible.at(-1)?.time ?? 0) - (visible[0]?.time ?? 0)) / 5000).toFixed(2)}s</text>)}
    {visible.map((f, i) => <rect key={f.seq + ':' + i} x={x(i) - 5} y="40" width="10" height="190" fill="transparent" className="cursor-crosshair" onClick={() => onSelect(frames.length - visible.length + i)}><title>{`Frame #${f.seq} · output ${f.output}`}</title></rect>)}
  </svg>;
}
