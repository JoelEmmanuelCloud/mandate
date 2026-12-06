import { useEffect, useRef, useState } from "react";
import { amount } from "./ui";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * Counts up from zero on entry and tweens between values when the data changes.
 * A changed value also gets a brief glow so a refresh is noticeable.
 */
export function AnimatedNumber({ value, animate = true, format = amount, duration = 1100 }: {
  value: number; animate?: boolean; format?: Intl.NumberFormat; duration?: number;
}) {
  const [visual, setVisual] = useState(animate ? 0 : value);
  const [pulse, setPulse] = useState(0);
  const current = useRef(visual);
  const settled = useRef(false);

  useEffect(() => {
    const preference = reduced();
    let frame = 0;
    const setValue = (next: number) => {
      current.current = next;
      setVisual(next);
    };
    if (settled.current && current.current !== value) setPulse((count) => count + 1);
    settled.current = true;
    if (!animate || preference.matches || current.current === value) {
      setValue(value);
      return;
    }
    const from = current.current;
    const start = performance.now();
    function tick(now: number) {
      const fraction = Math.max(0, Math.min(1, (now - start) / duration));
      setValue(fraction === 1 ? value : from + (value - from) * (1 - (1 - fraction) ** 4));
      if (fraction < 1) frame = requestAnimationFrame(tick);
    }
    function finish() {
      if (preference.matches) {
        cancelAnimationFrame(frame);
        setValue(value);
      }
    }
    preference.addEventListener("change", finish);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      preference.removeEventListener("change", finish);
    };
  }, [animate, value, duration]);

  return <><span className="number-reader">{format.format(value)}</span><span aria-hidden="true" key={pulse} className={pulse ? "number-pulse" : undefined}>{format.format(visual)}</span></>;
}
