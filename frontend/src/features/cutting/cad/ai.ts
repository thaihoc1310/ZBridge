import { searchKey } from "../materials.ts";
import { suggestFromTexts, type Reading, type Suggestion, type TextItem } from "./labels.ts";

type AiPart = { quantity_text: string; spec_texts: string[]; thickness_mm: number; quantity: number };
export type AiAnswer = { status: "PROCESSING" | "SUCCEEDED" | "FAILED"; parts: AiPart[] };

const POLL_MS = 1500;
const GIVE_UP_MS = 90_000;
const SNAPSHOT_MS = 30_000;
const POLL_MISSES = 3;
const lone = (text: string): TextItem => ({ text, x: 0, y: 0, h: 0 });
const numbers = (text: string) => (searchKey(text).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));
const itemKey = (item: Suggestion) => `${item.material}|${item.thickness}`;

/** What the label reader makes of a text on its own. */
function kindOf(text: string): "label" | "quantity" | "heading" | "other" {
  const alone = suggestFromTexts([lone(text)]);
  if (alone.warnings.length) return "quantity";
  const [item] = alone.items;
  if (!item) return "other";
  return item.warnings?.some((warning) => warning.startsWith("không ghi số lượng")) ? "heading" : "label";
}

/** Texts are named t1, t2... in the order sent. */
export const textId = (index: number) => `t${index + 1}`;

/** The AI only places quantities the label reader left without a thickness, under a heading; worth asking when both exist. */
export function needsAi(reading: Reading, texts: TextItem[]) {
  return reading.warnings.length > 0 && texts.some((t) => kindOf(t.text) === "heading");
}

/**
 * The label reader's reading, where the AI placed a lone quantity ("Chi tiết 3, SL: 20") under a heading
 * ("THÉP TẤM 10MM") the reader could not tie it to. A placement counts only if the texts are what the AI says
 * (a lone quantity, a heading) and hold its numbers; the pair is then read as one label by the shop's rules.
 */
export function fromAi(answer: AiAnswer, texts: TextItem[]): Reading {
  const byId = new Map(texts.map((t, i) => [textId(i), t.text]));
  const placed: TextItem[] = [];
  const claimed = new Set<string>();
  for (const part of answer.parts) {
    const own = byId.get(part.quantity_text);
    const heads = part.spec_texts.flatMap((id) => byId.get(id) ?? []);
    if (!own || claimed.has(part.quantity_text) || kindOf(own) !== "quantity" || !numbers(own).includes(part.quantity)) continue;
    if (!heads.length || heads.length !== part.spec_texts.length || heads.some((head) => kindOf(head) !== "heading")) continue;
    if (!heads.some((head) => numbers(head).includes(part.thickness_mm))) continue;
    claimed.add(part.quantity_text);
    placed.push(lone(`${heads.join("\n")}\n${own}`));
  }
  const reading = suggestFromTexts([...texts.filter((_, i) => !claimed.has(textId(i))), ...placed]);
  const byAi = new Set(suggestFromTexts(placed).items.map(itemKey));
  return { ...reading, items: reading.items.map((item) => (byAi.has(itemKey(item)) ? { ...item, ai: true } : item)) };
}

/** Picture + texts to the AI worker, then wait for its answer; null when it fails or takes too long. */
export async function readWithAi(fileName: string, dxf: string, texts: TextItem[]): Promise<Reading | null> {
  try {
    // Loaded here so the checks above stay importable outside the browser (tests).
    const [{ snapshot }, { api }] = await Promise.all([import("./snapshot"), import("../../../api/client")]);
    // A drawing the viewer never finishes must not keep the form waiting (and hiding the reader's result).
    const shot = await Promise.race([
      snapshot(dxf, texts),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("snapshot timeout")), SNAPSHOT_MS)),
    ]);
    const { id } = await api<{ id: string }>("/cutting/drawing-readings", {
      method: "POST", body: JSON.stringify({ file_name: fileName, image: shot.image, texts: shot.texts }),
    });
    // A lost poll (network blip, deploy) is skipped; a few in a row means the server is gone.
    for (let until = Date.now() + GIVE_UP_MS, misses = 0; Date.now() < until && misses < POLL_MISSES;) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      const answer = await api<AiAnswer>(`/cutting/drawing-readings/${id}`).catch(() => null);
      misses = answer ? 0 : misses + 1;
      if (answer?.status === "SUCCEEDED") return fromAi(answer, texts);
      if (answer?.status === "FAILED") return null;
    }
  } catch {
    // Suggestions are best effort: the label reader's result stands.
  }
  return null;
}
