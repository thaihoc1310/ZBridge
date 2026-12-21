import { Lock, Minus, Plus, Trash2 } from "lucide-react";
import { useCreateMaterial } from "../MaterialsModal";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { PERMISSIONS } from "../../../lib/permissions";
import { usePermissions } from "../../../lib/session";
import { MaterialDot } from "../components";
import type { CuttingLine, Material } from "../types";
import { Combobox } from "./Combobox";
import { blankLine, type DraftLine, type LineIssue } from "./draft";

type Props = {
  lines: DraftLine[]; onChange: (update: (lines: DraftLine[]) => DraftLine[]) => void; materials: Material[]; issues: Record<string, LineIssue>;
  locked: Map<string, CuttingLine>; held: Map<string, CuttingLine>; showErrors: boolean;
  /** Line key -> counter bumped each time a drawing suggestion lands on that line (re-plays the highlight). */ flash?: Record<string, number>;
};

export function LinesEditor({ lines, onChange, materials, issues, locked, held, showErrors, flash = {} }: Props) {
  const { can } = usePermissions();
  const create = useCreateMaterial();
  const toOption = (material: Material) => ({ value: material.id, label: material.name, leading: <MaterialDot name={material.name} /> });
  const options = materials.filter((material) => material.is_active).map(toOption);
  const patch = (key: string, changes: Partial<DraftLine>) => onChange((cur) => cur.map((line) => (line.key === key ? { ...line, ...changes } : line)));
  const addMaterial = can(PERMISSIONS.cuttingMaterialManage)
    ? (key: string) => async (name: string) => { const made = await create.mutateAsync(name); patch(key, { materialId: made.id, hint: undefined }); }
    : undefined;

  // A line whose material was deleted is still shown by name; `materials` includes those still used by old lines.
  const hidden = (line: DraftLine) => { const found = materials.find((material) => material.id === line.materialId && !material.is_active); return found && toOption(found); };

  return (
    <div className="space-y-3">
      {lines.map((line, index) => {
        const lock = locked.get(line.key);
        const holder = held.get(line.key)?.claimed_by?.name;
        const issue = showErrors ? issues[line.key] ?? {} : {};
        return (
          <div key={line.key} className={cn("relative rounded-xl border bg-card p-3.5", lock ? "border-border bg-muted/40" : "border-border")}>
            {flash[line.key] && (
              <>
                <span key={`f${flash[line.key]}`} aria-hidden className="pointer-events-none absolute inset-0 animate-flash rounded-xl bg-accent-soft opacity-0 ring-1 ring-inset ring-accent" />
                <span key={`t${flash[line.key]}`} className="pointer-events-none absolute right-2.5 top-1 z-10 animate-tag-fade text-[11px] font-semibold text-accent opacity-0">Mới</span>
              </>
            )}
            {/* relative: painted above the flash tint, so the fields stay crisp while it fades */}
            <div className="relative grid gap-3 min-[900px]:grid-cols-[2rem_minmax(0,1.6fr)_8rem_9.5rem_minmax(0,1.4fr)_2.75rem] min-[900px]:items-start">
              <span className="text-sm font-semibold text-muted-foreground min-[900px]:pt-3.5">#{index + 1}</span>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground min-[900px]:sr-only">Chất liệu</label>
                {lock ? <p className="flex min-h-12 items-center gap-2 text-lg font-semibold"><MaterialDot name={lock.material_name} />{lock.material_name}</p> : (
                  <Combobox label={`Chất liệu việc ${index + 1}`} options={options} current={hidden(line)} value={line.materialId} onChange={(value) => patch(line.key, { materialId: value, hint: undefined })}
                    placeholder={line.hint ? `Gợi ý: ${line.hint}` : "Chọn chất liệu"} invalid={Boolean(issue.material)} onCreate={addMaterial?.(line.key)} />
                )}
                {issue.material && <p className="mt-1 text-xs font-medium text-danger-fg">{issue.material}</p>}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground min-[900px]:sr-only" htmlFor={`t-${line.key}`}>Độ dày (mm)</label>
                {lock ? <p className="flex min-h-12 items-center text-lg font-semibold">{line.thickness} mm</p> : (
                  <div className="relative">
                    <input id={`t-${line.key}`} inputMode="decimal" className={cn("field min-h-12 pr-11 text-base font-semibold tabular-nums", issue.thickness && "border-red-500")} value={line.thickness} placeholder="1,5"
                      onChange={(event) => patch(line.key, { thickness: event.target.value })} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">mm</span>
                  </div>
                )}
                {issue.thickness && <p className="mt-1 text-xs font-medium text-danger-fg">{issue.thickness}</p>}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground min-[900px]:sr-only">Số lượng</label>
                {lock ? <p className="flex min-h-12 items-center text-lg font-semibold">× {line.quantity}</p> : (
                  <div className="flex items-center rounded-xl border border-border bg-input">
                    <button type="button" className="flex h-12 w-11 items-center justify-center rounded-l-xl text-muted-foreground hover:bg-muted" aria-label="Giảm số lượng" onClick={() => patch(line.key, { quantity: Math.max(1, line.quantity - 1) })}><Minus className="h-4 w-4" /></button>
                    <input inputMode="numeric" aria-label="Số lượng" className="h-12 w-full min-w-0 bg-transparent text-center text-base font-semibold tabular-nums outline-none" value={line.quantity || ""}
                      onChange={(event) => patch(line.key, { quantity: Number(event.target.value.replace(/\D/g, "")) })} />
                    <button type="button" className="flex h-12 w-11 items-center justify-center rounded-r-xl text-muted-foreground hover:bg-muted" aria-label="Tăng số lượng" onClick={() => patch(line.key, { quantity: line.quantity + 1 })}><Plus className="h-4 w-4" /></button>
                  </div>
                )}
                {issue.quantity && <p className="mt-1 text-xs font-medium text-danger-fg">{issue.quantity}</p>}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground min-[900px]:sr-only" htmlFor={`n-${line.key}`}>Ghi chú</label>
                {lock ? <p className="flex min-h-12 items-center text-sm">{line.note || "—"}</p> : (
                  <input id={`n-${line.key}`} className="field min-h-12" value={line.note} placeholder="Ghi chú (không bắt buộc)" onChange={(event) => patch(line.key, { note: event.target.value })} />
                )}
              </div>
              {lock || holder ? (
                <span title={lock ? "Việc đã cắt xong, không sửa được" : "Đang có người cắt: gỡ người nhận trước nếu muốn xóa"} className="flex h-12 w-11 items-center justify-center text-muted-foreground"><Lock className="h-4 w-4" /></span>
              ) : (
                <Button variant="ghost" className="h-12 w-11 p-0 text-muted-foreground hover:text-danger-fg" aria-label={`Xóa việc ${index + 1}`} disabled={lines.length === 1}
                  onClick={() => onChange((cur) => cur.filter((item) => item.key !== line.key))}><Trash2 className="h-4 w-4" /></Button>
              )}
            </div>
            {lock && <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground"><Lock className="h-3.5 w-3.5" />Đã cắt xong, không sửa được việc này.</p>}
            {holder && <p className="mt-2 text-sm text-warning-fg">{holder} đang cắt việc này. Sửa thì thợ vẫn giữ việc và thấy số mới.</p>}
            {issue.duplicate && <p className="mt-2 text-sm font-medium text-danger-fg">{issue.duplicate}</p>}
          </div>
        );
      })}
      <Button variant="secondary" className="w-full justify-center border-dashed" onClick={() => onChange((cur) => [...cur, blankLine()])}><Plus className="h-4 w-4" />Thêm việc</Button>
    </div>
  );
}
