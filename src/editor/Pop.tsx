import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** A button that opens a small floating panel. It is drawn over everything else, so nothing can cut it off. */
export function Pop({ label, title, className = "ghost", style, width = 260, children }: {
  label: ReactNode; title: string; className?: string; style?: React.CSSProperties; width?: number; children(close: () => void): ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number; h: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const open = () => {
    const r = btn.current!.getBoundingClientRect(), below = innerHeight - r.bottom - 14, above = r.top - 14, h = Math.min(460, Math.max(below, above));
    setAt({ x: Math.max(8, Math.min(r.left, innerWidth - width - 8)), y: below >= above || below >= 320 ? r.bottom + 6 : -1 * (innerHeight - r.top + 6), h });
  };
  useEffect(() => {
    if (!at) return;
    const down = (e: Event) => { const t = e.target as Node; if (!box.current?.contains(t) && !btn.current?.contains(t)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setAt(null); btn.current?.focus(); } };
    window.addEventListener("pointerdown", down, true); window.addEventListener("keydown", key, true); window.addEventListener("resize", close);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key, true); window.removeEventListener("resize", close); };
  }, [at]);
  const close = () => setAt(null);
  useLayoutEffect(() => { box.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: "center" }); }, [!!at]);
  return (
    <>
      <button ref={btn} type="button" className={className} style={style} title={title} aria-label={title} aria-haspopup="true" aria-expanded={!!at} onClick={() => (at ? close() : open())}>{label}</button>
      {at && createPortal(<div ref={box} className="pop" role="dialog" aria-label={title} style={{ left: at.x, width, maxHeight: at.h, ...(at.y >= 0 ? { top: at.y } : { bottom: -at.y }) }}>{children(close)}</div>, document.querySelector(".editor") ?? document.body)}
    </>
  );
}
