import { searchKey } from "../materials.ts";

// Reads the hand-typed part labels of a drawing ("Thép CT3 dày 5mm, SL: 6", "TÔN 8LY; SL: 04",
// "sus 304, 4mm, 24 t", "THÉP 10MM = 36", "Tấm 1390x780x10, SL=1"...) into cutting lines.

/** `ai`: read by the model from a picture of the drawing (the label reader was unsure). */
export type Suggestion = { material: string; thickness: number; quantity: number; note?: string; warnings?: string[]; ai?: boolean };
/** A text of the drawing's model space; x/y/h place it, for labels split over two texts. */
export type TextItem = { text: string; x: number; y: number; h: number };
export type Reading = { items: Suggestion[]; warnings: string[] };

type Label = {
  raw: string; at: TextItem; material?: string | null; thickness?: number; range?: string; quantity?: number;
  flat: boolean; name: string;
};

const INOX_GRADES: Record<string, string> = { "201": "INOX 201", "304": "INOX 304", "316": "INOX 316", "316l": "INOX 316L" };
const DEFAULT_MATERIAL = "THÉP CT3";

// On folded text (no accents, lowercase). Specific names come first: alternatives are tried in order at each position.
const MATERIAL = /\bton\s*den\b|\b(?:ton|tole)\s*(?:nham|gan)\b|\bchong\s*truot\b|\b(?:ton\s*)?ma\s*kem\b|\bton\s*kem\b|\b(?:inox|sus|ss(?=\s*\.?\s*(?:201|304|316)))\s*\.?\s*(?:201|304|316\s*l\b|316)?|\b(?:ct\s*|c|s)45c?\b|\b65\s*mn\b|\bss\s*400\b|\b(?:thep|ton|tole|ct\s*3)\b/g;
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const UNIT = String.raw`(?:mm|ly|li)`;
const QTY_SL = /(?:\bslg?\b|\bsl(?=\d)|\bso\s*luong\b|\bqty\b)\s*[:=;.,]?\s*(\d+)(?:\s*(?:cai|chiec|tam|thanh|c)\b)?/;
const QTY_EQ = /=\s*(\d+)(?:\s*(?:cai|chiec|tam|thanh|c)\b)?/;
const QTY_UNIT = /\b(\d+)\s*(?:t|tam|cai|chiec|thanh|c)\b/;
const T_EXPLICIT = new RegExp(String.raw`(?:\bchieu\s*day|\bday|\bt\s*=|\bt(?=\d)|\bvl\s*:)\s*:?\s*${NUM}\s*(?:${UNIT}|nn)?(?:\s*-\s*${NUM}\s*${UNIT}?)?`);
const T_UNIT = new RegExp(String.raw`${NUM}\s*${UNIT}?\s*-\s*${NUM}\s*${UNIT}\b|${NUM}\s*${UNIT}\b`);
const T_PLATE = new RegExp(String.raw`\d+\s*[x×*]\s*\d+\s*[x×*]\s*${NUM}`);
const T_BARE = new RegExp(String.raw`^\s*[,.]?\s*${NUM}(?![\d.,]*\s*[x×*])`);

const num = (value: string) => Number(value.replace(",", "."));
const blank = (text: string, at: number, length: number) => text.slice(0, at) + " ".repeat(length) + text.slice(at + length);

/** Catalog name for a material word; null for words that name no material (SS400). */
function materialOf(word: string, record: string): string | null {
  const w = word.replace(/[\s.]/g, "");
  if (w === "tonden") return "TÔN ĐEN";
  if (/nham|gan|chongtruot/.test(w)) return "TÔN NHÁM";
  if (w.includes("kem")) return "TÔN MẠ KẼM";
  if (/^(inox|sus|ss3|ss2)/.test(w) || w === "ss") {
    if (record.includes("xuoc")) return "INOX XƯỚC";
    if (/\b2b\b|\bmo\b/.test(record)) return "INOX MỜ - 2B";
    if (/\bnham\b/.test(record)) return "INOX NHÁM";
    const grade = w.replace(/^(inox|sus|ss)/, "");
    return INOX_GRADES[grade] ?? "INOX";
  }
  if (w === "ss400") return null;
  if (w === "65mn") return "65Mn";
  if (w.endsWith("45") || w === "s45c") return "THÉP CT45";
  return DEFAULT_MATERIAL;
}

/** One label (a part's spec) from a folded piece of text. */
function readRecord(record: string, raw: string, at: TextItem): Label {
  let rest = record;
  let material: string | null | undefined;
  let materialEnd = -1;
  let generic = true;
  for (const match of record.matchAll(MATERIAL)) {
    const found = materialOf(match[0], record);
    // "THÉP CT45", "thép mạ kẽm": a named grade beats the plain thép/tôn before it.
    const plain = /^(thep|ton|tole)$/.test(match[0]);
    if (found && (material === undefined || (generic && !plain))) {
      material = found;
      generic = plain;
      if (materialEnd < 0) materialEnd = match.index + match[0].length;
    }
    rest = blank(rest, match.index, match[0].length);
  }
  const take = (pattern: RegExp) => {
    const match = pattern.exec(rest);
    if (match) rest = blank(rest, match.index, match[0].length);
    return match;
  };
  let quantity = take(QTY_SL)?.[1];
  let low: string | undefined;
  let high: string | undefined;
  const explicit = take(T_EXPLICIT);
  if (explicit) [low, high] = [explicit[1], explicit[2]];
  else {
    const unit = take(T_UNIT);
    if (unit) [low, high] = unit[3] ? [unit[3], undefined] : [unit[1], unit[2]];
    else {
      const bare = materialEnd >= 0 ? T_BARE.exec(rest.slice(materialEnd)) : null;
      if (bare) { low = bare[1]; rest = blank(rest, materialEnd + bare.index, bare[0].length); }
      else low = take(T_PLATE)?.[1];
    }
  }
  quantity ??= take(QTY_EQ)?.[1];
  if (!quantity && low) quantity = take(QTY_UNIT)?.[1];
  const thickness = low ? num(low) : undefined;
  const flat = /\btrai\s*phoi\b/.test(record);
  const name = rest.replace(/\b(?:ban\s*)?trai\s*phoi\b|\bban\s*ve\b/g, " ").replace(/[^a-z]+/g, " ").trim();
  return {
    raw, at, material, flat, name,
    thickness: thickness && thickness <= 300 ? thickness : undefined,
    range: high && num(high) > num(low!) ? `${num(low!)}-${num(high)}` : undefined,
    quantity: quantity && Number(quantity) > 0 ? Number(quantity) : undefined,
  };
}

const hasQuantity = (line: string) => QTY_SL.test(line) || QTY_EQ.test(line);

/** A text holds one label, or several when its lines carry their own quantities (lists of plates). */
function readText(item: TextItem): Label[] {
  const raw = item.text.normalize("NFC").trim();
  const folded = searchKey(raw);
  const lines = folded.split("\n");
  if (lines.filter(hasQuantity).length < 2) return [readRecord(folded, raw, item)];
  const labels: Label[] = [];
  let buffer: string[] = [];
  for (const line of lines) {
    buffer.push(line);
    if (!hasQuantity(line)) continue;
    const label = readRecord(buffer.join("\n"), raw, item);
    // A list heading ("TẤM TÔN VUÔNG:") names the material of the lines under it.
    label.material ??= labels[labels.length - 1]?.material;
    labels.push(label);
    buffer = [];
  }
  return labels;
}

const distance = (a: TextItem, b: TextItem) => Math.hypot(a.x - b.x, a.y - b.y);
const specKey = (label: Label) => `${label.material}|${label.thickness}`;

/** Cutting lines for one drawing, plus what the engineer should double-check. */
export function suggestFromTexts(texts: TextItem[]): Reading {
  const labels = texts.flatMap(readText);
  const warnings: string[] = [];

  // "sl:4" written apart from "thép 12" on the same part: pair a lone quantity with the spec stacked next to it.
  const specs = labels.filter((label) => label.thickness && !label.quantity);
  const lone = labels.filter((item) => item.quantity && !item.thickness);
  for (const label of lone) {
    const near = specs.filter((spec) => !spec.quantity && distance(spec.at, label.at) <= 3 * Math.max(spec.at.h, label.at.h, 1))
      .sort((a, b) => distance(a.at, label.at) - distance(b.at, label.at))[0];
    if (!near) continue;
    near.quantity = label.quantity;
    label.quantity = undefined;
  }
  // "THÉP TẤM 10MM" heads a band of parts labelled only "Chi tiết 3, SL: 20": the nearest heading above,
  // the closest one sideways when several sit on that row.
  const headings = specs.filter((spec) => !spec.quantity);
  for (const label of lone.filter((item) => item.quantity)) {
    const above = headings.filter((spec) => spec.at.y > label.at.y);
    const row = Math.min(...above.map((spec) => spec.at.y));
    const heading = above.filter((spec) => spec.at.y - row <= 2 * Math.max(spec.at.h, 1))
      .sort((a, b) => Math.abs(a.at.x - label.at.x) - Math.abs(b.at.x - label.at.x))[0];
    if (!heading) continue;
    label.material ??= heading.material;
    label.thickness = heading.thickness;
    label.range = heading.range;
  }

  // A bent part is drawn twice; only its flat pattern ("trải phôi <name>") is cut.
  const flats = labels.filter((label) => label.flat && label.name && label.quantity);
  const kept = labels.filter((label) => {
    if (label.flat || !label.name || !label.quantity || !label.thickness) return true;
    const at = flats.findIndex((flat) => flat.name === label.name && specKey(flat) === specKey(label));
    if (at < 0) return true;
    flats.splice(at, 1);
    return false;
  });

  const counted = kept.filter((label) => label.quantity && label.thickness);
  const skipped = new Map<string, number>();
  for (const label of kept) {
    if (label.quantity && !label.thickness) skipped.set(label.raw, (skipped.get(label.raw) ?? 0) + 1);
  }
  for (const [raw, count] of skipped) warnings.push(`Bỏ qua «${raw.replace(/\s+/g, " ")}»${count > 1 ? ` (${count} chỗ)` : ""}: không đọc được độ dày`);

  // A spec without quantity heads a group of labelled parts; alone, it labels one part.
  const labelled = new Set(counted.map(specKey));
  const single = kept.filter((label) => !label.quantity && label.thickness && label.material && !labelled.has(specKey(label)));
  for (const label of single) { label.quantity = 1; labelled.add(specKey(label)); }

  const votes = new Map<string, number>();
  for (const label of counted) if (label.material) votes.set(label.material, (votes.get(label.material) ?? 0) + 1);
  const main = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_MATERIAL;

  const merged = new Map<string, Suggestion>();
  for (const label of [...counted, ...single]) {
    const notes: string[] = [];
    if (!label.material) notes.push(`không ghi vật liệu, tạm lấy ${main}`);
    if (label.material === "INOX") notes.push("inox không ghi mác 201/304");
    if (single.includes(label)) notes.push("không ghi số lượng, tạm tính 1");
    if (label.range) notes.push(`độ dày ghi ${label.range}mm, tạm lấy ${label.thickness}`);
    addTo(merged, {
      material: label.material ?? main, thickness: label.thickness!, quantity: label.quantity!,
      ...(label.range ? { note: `dày ${label.range}mm` } : {}), ...(notes.length ? { warnings: notes } : {}),
    });
  }
  return { items: [...merged.values()], warnings };
}

/** One line per material + thickness (the form's own rule): quantities add up, notes and warnings are kept. */
export function addTo(merged: Map<string, Suggestion>, item: Suggestion) {
  const key = `${item.material}|${item.thickness}`;
  const into = merged.get(key);
  if (!into) { merged.set(key, { ...item }); return; }
  into.quantity += item.quantity;
  into.note ??= item.note;
  if (item.ai) into.ai = true;
  const warnings = [...new Set([...(into.warnings ?? []), ...(item.warnings ?? [])])];
  if (warnings.length) into.warnings = warnings;
}
