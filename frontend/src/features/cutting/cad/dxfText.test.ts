import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { materialKey } from "../materials.ts";
import { decodeDxf } from "./decode.ts";
import { combineDrawings, parseAnnotations, stripMtext, suggestFromDxf } from "./dxfText.ts";

const load = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");
const summary = (name: string) =>
  suggestFromDxf(load(name)).map((s) => `${materialKey(s.material)}|${s.thickness}|${s.quantity}`);

const sampleB = ["thépct3|4|2", "thépct3|10|2", "inox304|2|12"];

test("sample drawings yield the expected lines", () => {
  assert.deepEqual(summary("sample-a.dxf"), ["inox304|1|2"]);
  assert.deepEqual(summary("sample-b.dxf"), sampleB);
  assert.deepEqual(summary("sample-b-from-dwg.dxf"), sampleB);
  assert.deepEqual(summary("sample-c-from-dwg.dxf"), ["inox304|1.5|6"]);
});

test("materialKey matches the backend name_key", () => {
  assert.equal(materialKey("inox-304."), "inox304");
  assert.equal(materialKey("Thép CT3"), "thépct3");
});

test("stripMtext and annotation edge cases", () => {
  assert.equal(stripMtext("{\\fArial|b0;\\H2;A}\\Pb %%c5"), "A b Ø5");
  const [hit] = parseAnnotations(["Inox 304 DÀY 1,5 mm; sl = 6"]);
  assert.deepEqual(hit, { material: "Inox 304", thickness: 1.5, quantity: 6 });
  assert.deepEqual(parseAnnotations(["không có gì"]), []);
});

test("combineDrawings: only the same drawing in both formats counts once", () => {
  const inox = (quantity: number) => [{ material: "Inox 304", thickness: 2, quantity }];
  const d = (kind: "dxf" | "dwg", items = inox(2)) => ({ kind, items });
  assert.equal(combineDrawings([d("dxf"), d("dxf"), d("dxf"), d("dxf"), d("dxf")])[0].quantity, 10);
  assert.equal(combineDrawings([d("dxf"), d("dwg", [{ material: "INOX304", thickness: 2, quantity: 2 }])])[0].quantity, 2);
  assert.equal(combineDrawings([d("dxf"), d("dwg"), d("dwg")])[0].quantity, 4);
  assert.equal(combineDrawings([d("dxf", inox(3)), d("dxf", inox(5))])[0].quantity, 8);
  assert.deepEqual(combineDrawings([{ kind: "dxf", items: [] }, d("dwg")]).map((s) => s.quantity), [2]);
});

test("annotation: line breaks and labels are not part of the material", () => {
  const texts = ["BẢN VẼ\\PInox 304 dày 2mm, SL:3", "Chi tiết 1: Inox 304 dày 2mm, SL:1"].map((t) => stripMtext(t, "\n"));
  assert.deepEqual(parseAnnotations(texts).map((s) => s.material), ["Inox 304", "Inox 304"]);
});

test("\\U+XXXX escapes and spelling variants", () => {
  assert.equal(stripMtext("d\\U+00E0y"), "dày");
  assert.equal(stripMtext("d\\U+0061\\U+0300y"), "dày"); // combining accent -> NFC
  for (const word of ["d\\U+00E0y", "dầy", "DÀY", "day"]) {
    const [hit] = parseAnnotations([stripMtext(`Inox 304 ${word} 2mm, SL:3`)]);
    assert.deepEqual(hit, { material: "Inox 304", thickness: 2, quantity: 3 }, word);
  }
});

test("decodeDxf picks the codepage for pre-2007 files", () => {
  const old = (ver: string) => Buffer.from(`0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\n${ver}\n9\n$DWGCODEPAGE\n3\nANSI_1258\n0\nENDSEC\n1\nd\xe0y`, "latin1");
  const view = (buf: Buffer) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  assert.ok(decodeDxf(view(old("AC1015"))).endsWith("dày"));
  assert.ok(!decodeDxf(view(old("AC1021"))).endsWith("dày")); // AC1021+ is UTF-8
});
