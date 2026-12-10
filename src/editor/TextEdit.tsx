import { useEffect, useRef, useState } from "react";
import type { TextEl } from "../data/types";
import { fontInfo } from "../design/fonts";
import { heightOf } from "../design/render";

/** Typing straight on the page: a text box that looks like the lettering it stands in for. */
export function TextEdit({ el, k, onText, onDone }: { el: TextEl; k: number; onText(t: string): void; onDone(text: string): void }) {
  const [v, setV] = useState(() => el.text.normalize("NFC"));
  const ref = useRef<HTMLTextAreaElement>(null), last = useRef(v);
  useEffect(() => { const t = ref.current!; t.focus({ preventScroll: true }); t.select(); }, []);
  const h = heightOf({ ...el, text: v || " " });
  return (
    <textarea ref={ref} className="textedit" aria-label="Nội dung chữ" value={v} spellCheck={false}
      onChange={(e) => { setV(e.target.value); last.current = e.target.value; onText(e.target.value); }}
      onBlur={() => onDone(last.current)}
      onKeyDown={(e) => { e.stopPropagation(); if (!e.nativeEvent.isComposing && (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey)))) e.currentTarget.blur(); }}
      style={{
        left: el.x * k, top: el.y * k, width: el.w * k + 1, height: h * k + 2, fontFamily: fontInfo(el.font).css, fontSize: el.size * k, fontWeight: el.weight, fontStyle: el.italic ? "italic" : undefined,
        lineHeight: el.leading ?? 1.2, letterSpacing: el.track ? `${el.track}em` : undefined, textAlign: el.align, textTransform: el.upper ? "uppercase" : undefined,
        color: el.outline ? el.outline.color : el.color, background: el.plate?.color, transform: el.rot ? `rotate(${el.rot}deg)` : undefined,
      }} />
  );
}
