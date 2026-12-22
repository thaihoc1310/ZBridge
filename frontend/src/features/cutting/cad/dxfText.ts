import { materialKey } from "../materials.ts";

export type Suggestion = { material: string; thickness: number; quantity: number };

/** Plain text of TEXT/MTEXT entities in the ENTITIES section (MTEXT chunks 3+1 joined). */
export function extractDxfTexts(dxf: string): string[] {
  const lines = dxf.split(/\r?\n/);
  const texts: string[] = [];
  let inEntities = false;
  let entity = "";
  let chunks: string[] = [];
  const flush = () => {
    if (entity === "TEXT" || entity === "MTEXT") {
      const text = stripMtext(chunks.join(""), "\n").trim();
      if (text) texts.push(text);
    }
    chunks = [];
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
  }
  flush();
  return texts;
}

/** Strip MTEXT formatting codes and DXF %% escapes. `\P` becomes `lineBreak`. */
export function stripMtext(value: string, lineBreak = " ") {
  return value
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[fHCAWQT][^;]*;/g, "")
    .replace(/\\[Pp]/g, lineBreak)
    .replace(/\\~/g, " ")
    .replace(/\\[LlOoKk]/g, "")
    .replace(/\\\\/g, "\\")
    .replace(/[{}]/g, "")
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .normalize("NFC");
}

const ANNOTATION = /(.+?)\s+d[àầa]y\s+(\d+(?:[.,]\d+)?)\s*mm[\s,.;]*SL\s*[:=]?\s*(\d+)/giu;

/** Matches "<material> dày <t> mm, SL: <n>" in any text. */
export function parseAnnotations(texts: string[]): Suggestion[] {
  const found: Suggestion[] = [];
  for (const raw of texts) {
    const text = raw.normalize("NFC");
    for (const match of text.matchAll(ANNOTATION)) {
      // A leading "label:" is not part of the material.
      const material = match[1].replace(/^[^:]*:/, "").replace(/^[\s.,;:]+|[\s.,;:]+$/g, "");
      const thickness = Number(match[2].replace(",", "."));
      const quantity = Number(match[3]);
      if (material && thickness > 0 && quantity > 0) found.push({ material, thickness, quantity });
    }
  }
  return found;
}

/** One suggestion per (material, thickness), quantities summed; first spelling wins. */
export function mergeSuggestions(items: Suggestion[]): Suggestion[] {
  const merged = new Map<string, Suggestion>();
  for (const item of items) {
    const key = `${materialKey(item.material)}|${item.thickness}`;
    const existing = merged.get(key);
    if (existing) existing.quantity += item.quantity;
    else merged.set(key, { ...item });
  }
  return [...merged.values()];
}

export const suggestFromDxf = (dxf: string) => mergeSuggestions(parseAnnotations(extractDxfTexts(dxf)));

const signature = (items: Suggestion[]) => items.map((item) => `${materialKey(item.material)}|${item.thickness}|${item.quantity}`).sort().join(";");

export type Drawing = { kind: "dxf" | "dwg"; items: Suggestion[] };

/** Per-file suggestions -> one list. A drawing equal to an earlier unmatched one of the OTHER format is the same drawing (paired 1:1, counted once); same-format files sum. */
export function combineDrawings(drawings: Drawing[]): Suggestion[] {
  const open: Record<Drawing["kind"], string[]> = { dxf: [], dwg: [] };
  const kept: Suggestion[][] = [];
  for (const { kind, items } of drawings) {
    if (!items.length) continue;
    const sig = signature(items);
    const other = open[kind === "dxf" ? "dwg" : "dxf"];
    const at = other.indexOf(sig);
    if (at >= 0) other.splice(at, 1);
    else { open[kind].push(sig); kept.push(items); }
  }
  return mergeSuggestions(kept.flat());
}
