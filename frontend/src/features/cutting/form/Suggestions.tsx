import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/Button";
import type { Suggestion } from "../cad/dxfText";
import { errorText } from "../api";
import { MaterialDot } from "../components";
import { formatMm } from "../format";
import { materialKey } from "../materials";
import type { Material } from "../types";

export const suggestionKey = (item: Suggestion) => `${materialKey(item.material)}|${item.thickness}`;

/** Catalog material for a drawing's text: same key, else one whose key ends the captured text (drops stray prefixes). */
export function findMaterial(materials: Material[], name: string) {
  const key = materialKey(name);
  return materials.find((material) => materialKey(material.name) === key)
    ?? materials.filter((material) => materialKey(material.name) && key.endsWith(materialKey(material.name))).sort((a, b) => b.name.length - a.name.length)[0];
}

export function Suggestions({ items, materials, canManage, onApply, onCreateMaterial }: {
  items: Suggestion[]; materials: Material[]; canManage: boolean; onApply: (items: Suggestion[]) => void; onCreateMaterial: (name: string) => Promise<void>;
}) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  if (!items.length) return null;
  const chosen = items.filter((item) => !skipped.has(suggestionKey(item)));
  const known = (item: Suggestion) => findMaterial(materials, item.material);
  return (
    <div className="rounded-xl border border-info-border bg-info-bg p-4">
      <p className="flex items-center gap-2 font-semibold text-info-fg"><Sparkles className="h-4 w-4" />Tìm thấy {items.length} việc trong bản vẽ</p>
      <ul className="mt-3 space-y-1">
        {items.map((item) => {
          const key = suggestionKey(item);
          const match = known(item);
          return (
            <li key={key} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
              <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-3 text-[15px] font-medium tabular-nums">
                <input type="checkbox" className="h-5 w-5 accent-blue-600" checked={!skipped.has(key)}
                  onChange={() => setSkipped((set) => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; })} />
                <MaterialDot name={item.material} />{match?.name ?? item.material} · <span className="font-semibold tabular-nums">{formatMm(item.thickness)}</span> × {item.quantity}
              </label>
              {match && !match.is_active && <span className="text-sm text-warning-fg">đang ẩn trong danh mục</span>}
              {!match && (
                <span className="text-sm text-warning-fg">
                  chưa có trong danh mục{canManage && <button type="button" disabled={creating} className="ml-2 font-semibold text-accent underline disabled:opacity-50" onClick={() => { setError(""); setCreating(true); onCreateMaterial(item.material).catch((failure) => setError(errorText(failure))).finally(() => setCreating(false)); }}>Thêm chất liệu</button>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm font-medium text-danger-fg">{error}</p>}
      <Button className="mt-2" disabled={!chosen.length} onClick={() => { onApply(chosen); setSkipped(new Set()); }}>Thêm vào phiếu</Button>
    </div>
  );
}
