import { parseDecimal } from "../format";
import type { CuttingLine, LineInput } from "../types";

export type DraftLine = { key: string; id?: string; materialId: string; thickness: string; quantity: number; note: string; hint?: string };

export const blankLine = (): DraftLine => ({ key: crypto.randomUUID(), materialId: "", thickness: "", quantity: 1, note: "" });
export const isBlank = (line: DraftLine) => !line.materialId && !line.thickness.trim() && !line.note.trim();

export const fromServer = (line: CuttingLine): DraftLine => ({
  key: line.id, id: line.id, materialId: line.material_id, thickness: String(line.thickness_mm).replace(".", ","), quantity: line.quantity, note: line.note ?? "",
});

export const toInput = (line: DraftLine): LineInput => ({
  ...(line.id ? { id: line.id } : {}), material_id: line.materialId, thickness_mm: parseDecimal(line.thickness), quantity: line.quantity, note: line.note.trim() || null,
});

export type LineIssue = { material?: string; thickness?: string; quantity?: string; duplicate?: string };

const normNote = (note: string) => note.trim().replace(/\s+/g, " ").toLocaleLowerCase();

export function validateLines(lines: DraftLine[]): Record<string, LineIssue> {
  const issues: Record<string, LineIssue> = {};
  const seen = new Map<string, number>();
  lines.forEach((line, index) => {
    const issue: LineIssue = {};
    const thickness = parseDecimal(line.thickness);
    if (!line.materialId) issue.material = "Chọn chất liệu";
    if (!(thickness > 0) || thickness > 9999) issue.thickness = "Nhập độ dày";
    else if (!/^\d+([.,]\d{1,3})?$/.test(line.thickness.trim())) issue.thickness = "Tối đa 3 số lẻ";
    if (!Number.isInteger(line.quantity) || line.quantity < 1) issue.quantity = "Tối thiểu 1";
    if (!issue.material && !issue.thickness) {
      const key = `${line.materialId}|${thickness}|${normNote(line.note)}`;
      const first = seen.get(key);
      if (first !== undefined) {
        issue.duplicate = `Giống việc ${first + 1}: cùng chất liệu và độ dày — hãy ghi chú khác nhau, ví dụ “Hình A, bên trái”.`;
      } else seen.set(key, index);
    }
    issues[line.key] = issue;
  });
  return issues;
}

export const hasIssues = (issues: Record<string, LineIssue>) => Object.values(issues).some((issue) => Object.keys(issue).length > 0);
