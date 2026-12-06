import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./ui";

/** Click-to-open liquid glass panel. Closes on outside press, focus leaving, or Escape. */
export function Popover({ label, trigger, triggerClass = "icon-button", align = "end", className = "", children }: {
  label: string; trigger: ReactNode; triggerClass?: string; align?: "start" | "end" | "center" | "up";
  className?: string; children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  const close = () => { setOpen(false); button.current?.focus(); };
  return <div className={`pop pop--${align} ${className}`} ref={root} onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); close(); } }}>
    <button type="button" ref={button} className={triggerClass} aria-label={label} title={label} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div className="pop-panel overlay" role="dialog" aria-label={label}>{typeof children === "function" ? children(close) : children}</div>}
  </div>;
}

/** A small menu that also opens while hovering with a mouse. */
export function HoverMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const hover = (next: boolean) => (event: { pointerType: string }) => {
    if (event.pointerType !== "mouse") return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), next ? 90 : 160);
  };
  return <div className="hover-menu" ref={root} onPointerEnter={hover(true)} onPointerLeave={hover(false)}
    onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); button.current?.focus(); } }}>
    <button type="button" ref={button} className="icon-button row-more" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" size={18} /></button>
    {open && <div className="menu-panel overlay" onClick={(event) => { if ((event.target as Element).closest("a, button")) setOpen(false); }}>{children}</div>}
  </div>;
}

/** Modal dialog with a liquid glass surface and frosted backdrop. */
export function GlassDialog({ open, onClose, label, className = "", children }: { open: boolean; onClose: () => void; label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  if (!open) return null;
  return <dialog ref={ref} className={`dialog overlay ${className}`} aria-label={label}
    onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    {children}
  </dialog>;
}

export type Toast = { id: number; tone: "success" | "error"; title: string; body: string };

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return <ol className="toasts" aria-live="polite">
    {toasts.map((toast) => <li key={toast.id} className={`toast toast--${toast.tone} overlay`}>
      <span className="toast-icon"><Icon name={toast.tone === "success" ? "check" : "close"} size={16} /></span>
      <div><strong>{toast.title}</strong><p>{toast.body}</p></div>
      <button type="button" className="icon-button" aria-label="Dismiss notification" onClick={() => dismiss(toast.id)}><Icon name="close" size={15} /></button>
    </li>)}
  </ol>;
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = (id: number) => setToasts((list) => list.filter((toast) => toast.id !== id));
  const push = (toast: Omit<Toast, "id">) => {
    const id = next.current++;
    setToasts((list) => [...list.slice(-2), { ...toast, id }]);
    window.setTimeout(() => dismiss(id), 4600);
  };
  return { toasts, push, dismiss };
}
