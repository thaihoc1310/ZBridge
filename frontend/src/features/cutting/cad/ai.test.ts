import assert from "node:assert/strict";
import { test } from "node:test";
import { fromAi, needsAi, type AiAnswer } from "./ai.ts";
import { suggestFromTexts, type Suggestion, type TextItem } from "./labels.ts";

const line = (s: Suggestion) => `${s.material}|${s.thickness}|${s.quantity}${s.note ? `|${s.note}` : ""}${s.ai ? "|ai" : ""}`;
/** t1, t2... placed far apart, so the label reader ties nothing by position. */
const drawing = (...texts: string[]) => texts.map((text, i): TextItem => ({ text, x: i * 1000, y: 0, h: 2.5 }));
const place = (quantity_text: string, heading: string, thickness_mm: number, quantity: number) =>
  ({ quantity_text, spec_texts: [heading], thickness_mm, quantity });
const answer = (...parts: AiAnswer["parts"]): AiAnswer => ({ status: "SUCCEEDED", parts });

test("the AI is asked only when a lone quantity and a heading it might belong to both exist", () => {
  const ask = (...texts: string[]) => needsAi(suggestFromTexts(drawing(...texts)), drawing(...texts));
  assert.equal(ask("Thép CT3 dày 5mm, SL: 6", "sl6"), false); // nothing to tie "sl6" to
  assert.equal(ask("THÉP TẤM 10MM", "Chi tiết 1\nSL: 04"), true);
  assert.equal(ask("THÉP TẤM 10MM", "Thép CT3 dày 5mm, SL: 6"), false); // nothing left unread
});

test("a lone quantity the AI places under a heading is read with it; everything else as before", () => {
  const texts = drawing("THÉP TẤM 10MM", "Chi tiết 1\nSL: 04", "Chi tiết 2\nSL: 20", "TÔN 2ly-3ly", "SL: 06", "sl6", "TÔN 6, SL=4", "BẢN TRẢI PHÔI, SL=4");
  const reading = fromAi(answer(
    place("t2", "t1", 10, 4),
    place("t3", "t1", 10, 20),
    place("t3", "t1", 10, 20), // the same quantity twice counts once
    place("t5", "t4", 2, 6), // a range heading keeps its note
    place("t6", "t1", 10, 9), // 9 is not what t6 says
    place("t8", "t7", 6, 4), // t7 is a part's own label, not a heading: a flat pattern is not counted twice
  ), texts);
  assert.deepEqual(reading.items.map(line), ["THÉP CT3|6|4", "THÉP CT3|10|24|ai", "THÉP CT3|2|6|dày 2-3mm|ai"]);
  assert.deepEqual(reading.warnings, ["Bỏ qua «sl6»: không đọc được độ dày", "Bỏ qua «BẢN TRẢI PHÔI, SL=4»: không đọc được độ dày"]);
  // Silent, the AI changes nothing.
  assert.deepEqual(fromAi(answer(), texts), suggestFromTexts(texts));
});
