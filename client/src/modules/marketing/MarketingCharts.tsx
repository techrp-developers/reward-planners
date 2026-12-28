import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import "./marketing.css";

/* Dependency-free charts for the marketing workspace. Colours come from the
   --mk-* tokens in marketing.css, so both portal themes are covered. */

export type Series = { name: string; color: string; values: number[] };
export type Slice = { name: string; color: string; value: number };
export type BarRow = { key: string; label: string; value: number; display?: string };

const vars = (values: Record<string, string | number>) => values as CSSProperties;
const number = (value: number) => value.toLocaleString("en-IN");
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const tickLabel = (value: number) => value < 10000 ? number(value) : compact.format(value);

/** Whole-number axis: at most four even steps that cover the largest value. */
function axis(max: number) {
  const rough = Math.max(max, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map(factor => factor * power).find(value => value >= rough) ?? 1);
  const top = Math.ceil(Math.max(max, 1) / step) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

export function ChartCard({ title, subtitle, head, rows, empty, delay = 0, className = "", children }: {
  title: string; subtitle?: string; head: string[]; rows: (string | number)[][];
  empty?: string | false; delay?: number; className?: string; children: ReactNode;
}) {
  return <section className={"mk-card mk-enter " + className} style={vars({ "--i": delay })}>
    <h2 className="mk-card-title">{title}</h2>
    {subtitle && <p className="mk-card-subtitle">{subtitle}</p>}
    {empty ? <p className="mk-empty">{empty}</p> : <>
      <div className="mk-card-body">{children}</div>
      <details className="mk-data"><summary>View data</summary>
        <div className="overflow-x-auto"><table>
          <thead><tr>{head.map(name => <th key={name}>{name}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{typeof cell === "number" ? number(cell) : cell}</td>)}</tr>)}</tbody>
        </table></div>
      </details>
    </>}
  </section>;
}

function Legend({ items }: { items: { name: string; color: string }[] }) {
  return <ul className="mk-legend">{items.map(item => <li key={item.name}><i style={{ background: item.color }} />{item.name}</li>)}</ul>;
}

function Tooltip({ title, items, className = "", style }: {
  title: string; items: { name: string; color: string; value: number }[]; className?: string; style?: CSSProperties;
}) {
  return <div className={"mk-tooltip " + className} style={style} aria-hidden="true">
    <b>{title}</b>
    {items.map(item => <span key={item.name}><i style={{ background: item.color }} />{item.name}<strong>{number(item.value)}</strong></span>)}
  </div>;
}

function Grid({ ticks, top }: { ticks: number[]; top: number }) {
  return <>{ticks.map(tick => <div key={tick} className="mk-grid-line" style={{ bottom: `${tick / top * 100}%` }}><span>{tickLabel(tick)}</span></div>)}</>;
}

/** Columns stacked by series; each column can be hovered, focused and, optionally, clicked. */
export function StackedColumns({ labels, series, current, selected, onSelect }: {
  labels: string[]; series: Series[]; current?: number; selected?: number; onSelect?: (index: number) => void;
}) {
  const totals = labels.map((_, i) => series.reduce((sum, item) => sum + item.values[i], 0));
  const { top, ticks } = axis(Math.max(...totals));
  return <>
    <Legend items={series} />
    <div className="mk-plot">
      <Grid ticks={ticks} top={top} />
      <div className="mk-columns">{labels.map((label, i) => {
        const items = series.map(item => ({ name: item.name, color: item.color, value: item.values[i] }));
        const name = `${label}: ${totals[i]} total. ${items.map(item => `${item.name} ${item.value}`).join(", ")}`;
        const side = i < 2 ? "mk-tooltip-start" : i > labels.length - 3 ? "mk-tooltip-end" : "";
        const content = <>
          <span className="mk-stack" style={vars({ height: `${totals[i] / top * 100}%`, "--i": i })}>
            {items.filter(item => item.value).map(item => <span key={item.name} style={{ flexGrow: item.value, background: item.color }} />)}
          </span>
          <span className="mk-column-label">{label.split(" ")[0]}<span> {label.split(" ").slice(1).join(" ")}</span></span>
          <Tooltip className={side} title={`${label} · ${number(totals[i])} total`} items={items} />
        </>;
        const className = "mk-column" + (i === current ? " is-current" : "") + (i === selected ? " is-selected" : "");
        return onSelect
          ? <button type="button" key={label} className={className} aria-label={name} aria-pressed={i === selected} onClick={() => onSelect(i)}>{content}</button>
          : <div key={label} className={className} role="img" tabIndex={0} aria-label={name}>{content}</div>;
      })}</div>
    </div>
  </>;
}

/** Part-to-whole ring. The legend prints every value, so hovering only adds emphasis. */
export function Donut({ slices, caption }: { slices: Slice[]; caption: string }) {
  const [active, setActive] = useState<string | null>(null);
  const total = slices.reduce((sum, item) => sum + item.value, 0);
  const shown = slices.filter(item => item.value);
  const arcs = shown.map((item, i) => ({
    ...item, share: item.value / total * 100,
    start: shown.slice(0, i).reduce((sum, previous) => sum + previous.value, 0) / total * 100,
  }));
  const focus = slices.find(item => item.name === active);
  const gap = arcs.length > 1 ? 0.8 : 0;
  return <div className="mk-donut">
    <div className="mk-donut-ring">
      <svg viewBox="0 0 120 120" role="img" aria-label={slices.map(item => `${item.name} ${item.value}`).join(", ")}>
        <circle className="mk-donut-track" cx="60" cy="60" r="48" />
        {arcs.map((item, i) => <circle key={item.name} className="mk-donut-arc" cx="60" cy="60" r="48" pathLength={100}
          strokeDasharray={`${Math.max(item.share - gap, 0.4)} 100`} strokeDashoffset={-item.start}
          style={vars({ stroke: item.color, "--i": i, opacity: active && active !== item.name ? 0.3 : 1 })}
          onPointerEnter={() => setActive(item.name)} onPointerLeave={() => setActive(null)} />)}
      </svg>
      <div className="mk-donut-center" aria-hidden="true"><strong>{number(focus?.value ?? total)}</strong><span>{focus?.name ?? caption}</span></div>
    </div>
    <ul className="mk-donut-legend">{slices.map(item => <li key={item.name} onPointerEnter={() => setActive(item.name)} onPointerLeave={() => setActive(null)}>
      <i style={{ background: item.color }} /><span>{item.name}</span><strong>{number(item.value)}</strong><em>{total ? Math.round(item.value / total * 100) : 0}%</em>
    </li>)}</ul>
  </div>;
}

/** Ranked single-colour bars with the value printed on every row. */
export function BarList({ rows, selected, onSelect }: { rows: BarRow[]; selected?: string; onSelect?: (key: string) => void }) {
  const max = Math.max(...rows.map(row => row.value), 1);
  return <ul className="mk-bars">{rows.map((row, i) => {
    const content = <>
      <span className="mk-bar-label">{row.label}</span>
      <span className="mk-bar-track"><i style={vars({ width: `${row.value / max * 100}%`, "--i": i })} /></span>
      <strong>{row.display ?? number(row.value)}</strong>
    </>;
    return <li key={row.key}>{onSelect
      ? <button type="button" className={"mk-bar" + (selected === row.key ? " is-selected" : "")} aria-pressed={selected === row.key} onClick={() => onSelect(row.key)}>{content}</button>
      : <div className="mk-bar">{content}</div>}</li>;
  })}</ul>;
}

/** Horizontal stacked bars: bar length is the row total, segments are its parts. */
export function SegmentBars({ rows, legend }: { rows: { key: string; label: string; note?: string; segments: Slice[] }[]; legend: { name: string; color: string }[] }) {
  const totals = rows.map(row => row.segments.reduce((sum, item) => sum + item.value, 0));
  const max = Math.max(...totals, 1);
  return <>
    <Legend items={legend} />
    <ul className="mk-segments">{rows.map((row, i) => {
      const parts = row.segments.filter(item => item.value);
      return <li key={row.key} tabIndex={0} aria-label={`${row.label}: ${totals[i]} people. ${parts.map(item => `${item.name} ${item.value}`).join(", ")}`}>
        <span className="mk-segment-label"><b>{row.label}</b>{row.note && <small>{row.note}</small>}</span>
        <span className="mk-segment-track"><span style={vars({ width: `${totals[i] / max * 100}%`, "--i": i })}>
          {parts.map(item => <i key={item.name} style={{ flexGrow: item.value, background: item.color }} />)}
        </span></span>
        <strong>{number(totals[i])}</strong>
        <Tooltip title={`${number(totals[i])} people`} items={parts} />
      </li>;
    })}</ul>
  </>;
}

/** Time series with a crosshair that follows the pointer or the arrow keys. */
export function LineChart({ labels, series, label }: { labels: string[]; series: Series[]; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const last = labels.length - 1;
  const { top, ticks } = axis(Math.max(...series.flatMap(item => item.values)));
  const x = (i: number) => last ? i / last * 100 : 50;
  const y = (value: number) => 100 - value / top * 100;
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(Math.min(last, Math.max(0, Math.round((event.clientX - box.left) / box.width * last))));
  };
  const key = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setActive(value => Math.min(last, Math.max(0, (value ?? last) + step)));
  };
  const items = active === null ? [] : series.map(item => ({ name: item.name, color: item.color, value: item.values[active] }));
  return <>
    <Legend items={series} />
    <div className="mk-plot">
      <Grid ticks={ticks} top={top} />
      <div className="mk-line" role="img" tabIndex={0} aria-label={label} onPointerMove={move} onPointerLeave={() => setActive(null)}
        onFocus={() => setActive(value => value ?? last)} onBlur={() => setActive(null)} onKeyDown={key}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {series.map((item, s) => {
            const line = item.values.map((value, i) => `${i ? "L" : "M"}${x(i)} ${y(value)}`).join("");
            return <g key={item.name}>
              {!s && <path className="mk-line-area" d={`${line}L100 100L0 100Z`} fill={item.color} />}
              <path className="mk-line-path" d={line} stroke={item.color} vectorEffect="non-scaling-stroke" />
            </g>;
          })}
        </svg>
        {active !== null && <>
          <div className="mk-crosshair" style={{ left: `${x(active)}%` }} />
          {series.map(item => <i key={item.name} className="mk-dot" style={{ left: `${x(active)}%`, top: `${y(item.values[active])}%`, background: item.color }} />)}
          <Tooltip className={"is-open " + (x(active) > 50 ? "mk-tooltip-left" : "mk-tooltip-right")} style={{ left: `${x(active)}%` }} title={labels[active]} items={items} />
        </>}
      </div>
      <div className="mk-line-labels" aria-hidden="true"><span>{labels[0]}</span><span>{labels[Math.round(last / 2)]}</span><span>{labels[last]}</span></div>
    </div>
  </>;
}

/** Progress towards a whole, on a lighter track of the same hue. */
export function Meter({ label, value, total, display }: { label: string; value: number; total: number; display: string }) {
  const percent = total > 0 ? Math.min(100, value / total * 100) : 0;
  return <div className="mk-meter">
    <div><span>{label}</span><strong>{display}</strong></div>
    <div className="mk-meter-track" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${percent}%` }} /></div>
  </div>;
}
