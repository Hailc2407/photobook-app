import { useState } from "react";
import { FONTS, FONT_KINDS, addUserFont, ensureFont, fontInfo, nearWeight } from "../design/fonts";
import type { TextEl } from "../data/types";
import { useBook } from "../store/useBook";
import { Icon } from "../reader/icons";
import { Pop } from "./Pop";

/** Choose a font by looking at it: every name is followed by the user's own words set in that font. */
export function FontPicker({ el, onPick, className = "fontbtn" }: { el: TextEl; onPick(p: Partial<TextEl>): void; className?: string }) {
  const say = useBook((s) => s.say), cur = fontInfo(el.font), [, tick] = useState(0);
  const sample = el.text.normalize("NFC").split("\n").find((l) => l.trim())?.trim().slice(0, 26) || "Kỷ niệm đẹp";
  const use = async (id: string) => { const weight = nearWeight(id, el.weight); await ensureFont(id, weight, el.italic, el.text); onPick({ font: id, weight }); };
  const add = async (f: File | undefined) => {
    if (!f) return;
    try {
      const id = await addUserFont(f), lacks = fontInfo(id).lacks;
      tick((n) => n + 1); await use(id);
      say(lacks ? `Phông “${fontInfo(id).name}” thiếu ${lacks.length} chữ có dấu (ví dụ ${[...lacks].slice(0, 5).join(" ")}). Các chữ đó sẽ hiện bằng phông khác.` : `Đã thêm phông “${fontInfo(id).name}”, đủ dấu tiếng Việt.`);
    } catch { say("Tệp này không phải phông chữ dùng được."); }
  };
  return (
    <Pop title="Phông chữ" className={className} width={300} style={{ fontFamily: cur.css }} label={<><span>{cur.name}</span><Icon n="down" size={14} /></>}>
      {(close) => (
        <div className="fontlist">
          {FONT_KINDS.map(([kind, name]) => {
            const list = FONTS.filter((f) => f.kind === kind);
            return list.length > 0 && (
              <section key={kind}>
                <h6>{name}</h6>
                {list.map((f) => (
                  <button key={f.id} data-on={f.id === cur.id} onClick={() => { void use(f.id); close(); }}>
                    <b style={{ fontFamily: f.css, fontWeight: nearWeight(f.id, 400) }}>{sample}</b><small>{f.name} · {f.hint}</small>
                  </button>
                ))}
              </section>
            );
          })}
          <label className="ghost sm filelike"><Icon n="upload" size={14} /> Thêm phông của bạn<input type="file" hidden accept=".ttf,.otf,.woff,.woff2" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void add(f).then(close); }} /></label>
        </div>
      )}
    </Pop>
  );
}
