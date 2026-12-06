import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatedNumber } from "./AnimatedNumber";
import { niceMax } from "./insights";
import { amount, date } from "./ui";

/** False for the first frame, so CSS transitions can grow marks from zero on entry. */
export function useEntered() {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setEntered(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  return entered;
}

export type Bar = { key: number; value: number; label: string; at: string; href: string; detail: ReactNode };

/** Pill bar chart with value bubbles, after the reference "Ticket Sales" tile. */
export function BarChart({ bars, unit, format = amount }: { bars: Bar[]; unit: string; format?: Intl.NumberFormat }) {
  const entered = useEntered();
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...bars.map((bar) => bar.value)));
  const ticks = [1, .75, .5, .25, 0].map((step) => step * max);
  const highlight = active ?? bars.length - 1;
  return <div className="bars" onPointerLeave={() => setActive(null)}>
    <ol className="bars-axis" aria-hidden="true">{ticks.map((tick) => <li key={tick}>{amount.format(Math.round(tick))}</li>)}</ol>
    <ol className="bars-plot" style={{ "--count": bars.length } as CSSProperties} aria-label={`Treasury ${unit} per snapshot`}>
      {bars.map((bar, index) => {
        const height = max ? bar.value / max * 100 : 0;
        return <li key={bar.key} className={`bar${index === highlight ? " bar--on" : ""}`}>
          <a href={bar.href} style={{ "--h": entered ? `${height}%` : "0%", "--delay": `${index * 55}ms` } as CSSProperties}
            onPointerEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}
            aria-label={`${bar.label}, ${date.format(new Date(bar.at))}: ${format.format(bar.value)} ${unit}`}>
            <span className="bar-fill"><span className="bar-value"><AnimatedNumber value={bar.value} format={format} /></span></span>
          </a>
          <span className="bar-label" aria-hidden="true">{bar.label}</span>
          {index === active && <div className="bar-tip overlay" role="tooltip">{bar.detail}</div>}
        </li>;
      })}
    </ol>
  </div>;
}
