import { addTo, suggestFromTexts, type Reading, type Suggestion, type TextItem } from "./labels.ts";

export type { Reading, Suggestion, TextItem } from "./labels.ts";

/** TEXT/MTEXT of the ENTITIES section (model space) with their insertion point and height. */
export function extractDxfTexts(dxf: string): TextItem[] {
  const lines = dxf.split(/\r?\n/);
  const texts: TextItem[] = [];
  let inEntities = false;
  let entity = "";
  let chunks: string[] = [];
  let x = 0, y = 0, h = 0;
  let embedded = false;
  const flush = () => {
    if (entity === "TEXT" || entity === "MTEXT") {
      const text = stripMtext(chunks.join(""), "\n").trim();
      if (text) texts.push({ text, x, y, h });
    }
    chunks = [];
    x = y = h = 0;
    embedded = false;
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1];
    if (code === "0") {
      flush();
      entity = value.trim();
      if (entity === "ENDSEC") inEntities = false;
      continue;
    }
    if (code === "2" && entity === "SECTION") inEntities = value.trim() === "ENTITIES";
    if (!inEntities) continue;
    if (code === "3" || code === "1") chunks.push(value);
    else if (code === "101") embedded = true; // MTEXT "Embedded Object" repeats 10/20/40 with other meanings
    else if (embedded) continue;
    else if (code === "10") x = Number(value);
    else if (code === "20") y = Number(value);
    else if (code === "40") h = Number(value);
  }
  flush();
  return texts;
}

/** Strip MTEXT formatting codes and DXF %% escapes. `\P` becomes `lineBreak`. */
export function stripMtext(value: string, lineBreak = " ") {
  return value
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[fFHCAWQTp][^;]*;/g, "")
    .replace(/\\P/g, lineBreak)
    .replace(/\\~/g, " ")
    .replace(/\\[LlOoKk]/g, "")
    .replace(/\\\\/g, "\\")
    .replace(/[{}]/g, "")
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .normalize("NFC");
}

export const suggestFromDxf = (dxf: string): Reading => suggestFromTexts(extractDxfTexts(dxf));

const signature = (items: Suggestion[]) => items.map((item) => `${item.material}|${item.thickness}|${item.quantity}|${item.note ?? ""}`).sort().join(";");

/** `pending`: the AI is still reading it; its own reading is not offered meanwhile. */
export type Drawing = Reading & { kind: "dxf" | "dwg"; pending?: boolean };

/** Per-file readings -> one. A drawing equal to an earlier unmatched one of the OTHER format is the same drawing (paired 1:1, counted once); same-format files sum. */
export function combineDrawings(drawings: Drawing[]): Reading {
  const open: Record<Drawing["kind"], string[]> = { dxf: [], dwg: [] };
  const kept: Reading[] = [];
  for (const drawing of drawings) {
    if (!drawing.items.length) { kept.push({ items: [], warnings: drawing.warnings }); continue; }
    const sig = signature(drawing.items);
    const other = open[drawing.kind === "dxf" ? "dwg" : "dxf"];
    const at = other.indexOf(sig);
    if (at >= 0) other.splice(at, 1);
    else { open[drawing.kind].push(sig); kept.push(drawing); }
  }
  const merged = new Map<string, Suggestion>();
  for (const item of kept.flatMap((reading) => reading.items)) addTo(merged, item);
  return { items: [...merged.values()], warnings: [...new Set(kept.flatMap((reading) => reading.warnings))] };
}
