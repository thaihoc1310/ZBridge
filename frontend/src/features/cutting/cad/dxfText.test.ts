import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { materialKey } from "../materials.ts";
import { decodeDxf } from "./decode.ts";
import { combineDrawings, extractDxfTexts, stripMtext, suggestFromDxf, type Suggestion } from "./dxfText.ts";
import { suggestFromTexts, type TextItem } from "./labels.ts";

const load = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");
const line = (s: Suggestion) => `${s.material}|${s.thickness}|${s.quantity}${s.note ? `|${s.note}` : ""}`;
const summary = (name: string) => suggestFromDxf(load(name)).items.map(line);
/** Texts placed far apart unless a position is given. */
const read = (...texts: (string | TextItem)[]) =>
  suggestFromTexts(texts.map((text, i) => (typeof text === "string" ? { text, x: i * 1000, y: 0, h: 2.5 } : text)));
const lines = (...texts: (string | TextItem)[]) => read(...texts).items.map(line);

const sampleB = ["THÉP CT3|4|2", "THÉP CT3|10|2", "INOX 304|2|12"];

test("sample drawings yield the expected lines", () => {
  assert.deepEqual(summary("sample-a.dxf"), ["INOX 304|1|2"]);
  assert.deepEqual(summary("sample-b.dxf"), sampleB);
  assert.deepEqual(summary("sample-b-from-dwg.dxf"), sampleB);
  assert.deepEqual(summary("sample-c-from-dwg.dxf"), ["INOX 304|1.5|6"]);
});

test("materialKey matches the backend name_key", () => {
  assert.equal(materialKey("inox-304."), "inox304");
  assert.equal(materialKey("Thép CT3"), "thépct3");
});

test("stripMtext: formatting codes, paragraph properties and escapes", () => {
  assert.equal(stripMtext("{\\fArial|b0;\\H2;A}\\Pb %%c5"), "A b Ø5");
  assert.equal(stripMtext("\\pxt360;Thép CT3"), "Thép CT3");
  assert.equal(stripMtext("{\\Fromand|c0;∅218}"), "∅218");
  assert.equal(stripMtext("d\\U+0061\\U+0300y"), "dày"); // combining accent -> NFC
});

test("every way the shop writes a label", () => {
  const cases: [string, string][] = [
    ["Thép CT3 dày 5mm, SL: 6", "THÉP CT3|5|6"],
    ["Thép ct3 5mm sl 6", "THÉP CT3|5|6"],
    ["thep ct3 t5 sl6", "THÉP CT3|5|6"],
    ["Thép CT3, dày 14mm\n    SL: 04", "THÉP CT3|14|4"],
    ["CT3. SL:04. Dày 8mm", "THÉP CT3|8|4"],
    ["TÔN 6LY; SL: 02", "THÉP CT3|6|2"],
    ["TÔN 8, SL=24 CÁI", "THÉP CT3|8|24"],
    ["TON 14 SL =1", "THÉP CT3|14|1"],
    ["THÉP 10MM = 36", "THÉP CT3|10|36"],
    ["tôn 4mm, 04 t", "THÉP CT3|4|4"],
    ["thép 5mm 12 tấm", "THÉP CT3|5|12"],
    ["Tôn đen T = 6ly, chấn thành V75\nSL = 22 cái", "TÔN ĐEN|6|22"],
    ["Đà sau\nSL: 13\nVL:Tole 4 mm", "THÉP CT3|4|13"],
    ["TÔN DÀY 2MM\nVL: SS400\nSL:\t05", "THÉP CT3|2|5"],
    ["Thép CT3. Dày 2nn. SL:01", "THÉP CT3|2|1"],
    ["Ct3  ( dày 3 mm)\nslg : 4 thanh", "THÉP CT3|3|4"],
    ["Thanh U 130 x 2500x50\nCt3  ( dày 3 mm)\nslg : 2  Thanh", "THÉP CT3|3|2"],
    ["Bản trải phôi thùng\nThép CT3, dày 3mm, SL:02\nLốc đường kính ngoài 666mm\n( Chú ý: Lốc 2 tấm ngược chiều nhau )", "THÉP CT3|3|2"],
    ["sus 304, 1.5mm,01 t", "INOX 304|1.5|1"],
    ["INOX 304 16LY; SL: 02", "INOX 304|16|2"],
    ["x2 INOX 304, SL: 06, dày 12mm", "INOX 304|12|6"],
    ["Tấm 1: Inox304, chiều dày 1.2mm, SL: 01", "INOX 304|1.2|1"],
    ["inox 316 25mm, SL: 01", "INOX 316|25|1"],
    ["CÁNH KHUẤY, INOX 316L DÀY 8mm\nSL: 36", "INOX 316L|8|36"],
    ["INOX 201 dày 1.2mm, SL: 10", "INOX 201|1.2|10"],
    ["Inox xước 1.2mm SL 4", "INOX XƯỚC|1.2|4"],
    ["INOX MỜ - 2B dày 2mm, SL: 5", "INOX MỜ - 2B|2|5"],
    ["INOX NHÁM dày 3mm, SL: 4", "INOX NHÁM|3|4"],
    ["THÉP CT45 dày 20mm, SL: 2", "THÉP CT45|20|2"],
    ["thép C45 dày 10 sl 2", "THÉP CT45|10|2"],
    ["TÔN MẠ KẼM dày 1.2mm, SL: 4", "TÔN MẠ KẼM|1.2|4"],
    ["thép mạ kẽm 1 ly SL 3", "TÔN MẠ KẼM|1|3"],
    ["tôn nhám 3 ly,\nKT: 380x290 =4", "TÔN NHÁM|3|4"],
    ["Lợp là inox 304 1600x60x1 mm=2", "INOX 304|1|2"],
    ["sus 304, 5-6mm, 06 t\nphôi khách", "INOX 304|5|6|dày 5-6mm"],
    ["TÔN 2ly-3ly, SL=4 cái", "THÉP CT3|2|4|dày 2-3mm"],
  ];
  for (const [text, want] of cases) assert.deepEqual(lines(text), [want], text);
});

test("a list of plates in one text: each line is a label, the heading gives the material", () => {
  assert.deepEqual(lines("TẤM TÔN VUÔNG:\n425x720x4, SL=8\n1700x20x3, SL=6"), ["THÉP CT3|4|8", "THÉP CT3|3|6"]);
});

test("the same label on several parts adds up; same material and thickness is one line", () => {
  assert.deepEqual(lines("THÉP 6MM = 4", "THÉP 10MM = 2", "THÉP 10MM = 2", "THÉP 10MM = 4"), ["THÉP CT3|6|4", "THÉP CT3|10|8"]);
});

test("a bent view next to its flat pattern is not cut", () => {
  assert.deepEqual(lines("trải phôi tai trên tôn 12mm, SL: 04", "tai trên tôn 12mm, SL: 04", "tấm gá tai, tôn 10mm, SL: 04"), ["THÉP CT3|12|4", "THÉP CT3|10|4"]);
  // Without a part name there is nothing to pair: both are parts.
  assert.deepEqual(lines("TRẢI PHÔI INOX 304, DÀY 1,5mm, SL=2", "INOX 304, DÀY 1,5mm, SL=2"), ["INOX 304|1.5|4"]);
});

test("headings, lone specs and quantities written apart", () => {
  // "TÔN 5LY" heads a box of labelled parts.
  assert.deepEqual(lines("TÔN 5LY", "TÔN 5LY; SL: 02", "TÔN 5LY; SL: 03"), ["THÉP CT3|5|5"]);
  // Alone, a spec labels one part.
  const lone = read("thép 3mm", "thép 5mm 12 tấm");
  assert.deepEqual(lone.items.map(line), ["THÉP CT3|5|12", "THÉP CT3|3|1"]);
  assert.deepEqual(lone.items[1].warnings, ["không ghi số lượng, tạm tính 1"]);
  // "sl:4" right above "thép 12" on the same part.
  const split = read({ text: "sl:4", x: 0, y: 10, h: 5 }, { text: "thép 12", x: 0, y: 2, h: 5 }, { text: "sl:8", x: 500, y: 10, h: 5 }, { text: "thép 10 mm", x: 500, y: 2, h: 5 });
  assert.deepEqual(split.items.map(line), ["THÉP CT3|12|4", "THÉP CT3|10|8"]);
  // Bands of parts under "THÉP TẤM <t> MM" headings, the parts only numbered: each part takes the heading above it.
  const at = (text: string, x: number, y: number, h = 80) => ({ text, x, y, h });
  const bands = read(
    at("THÉP TẤM 3 MM", 0, 900, 100), at("Chi tiết 1\nSL: 08", 0, 0),
    at("THÉP TẤM 6 MM", 30, -480, 100), at("Chi tiết 1\nSL: 02", 1300, -2800), at("Chi tiết 2\nSL: 01", 13700, -2800),
    at("THÉP TẤM 10MM", 0, -3250, 100), at("Chi tiết 1\nSL: 04", -150, -4450), at("Chi tiết 6\nSL: 24", 4000, -4450, 595),
  );
  assert.deepEqual(bands.items.map(line), ["THÉP CT3|3|8", "THÉP CT3|6|3", "THÉP CT3|10|28"]);
  assert.deepEqual(bands.warnings, []);
  assert.ok(bands.items.every((item) => !item.warnings));
  // Notes and titles are not labels.
  assert.deepEqual(lines("Ghi chú: Hàn 2 miếng 10mm vào chân cột", "BẢN TRẢI PHÔI", "Cắt thuê inox 316 mm", "Số lượng"), []);
});

test("what the engineer must check is reported", () => {
  const noGrade = read("INOX DÀY 8, SL=6");
  assert.deepEqual(noGrade.items.map(line), ["INOX|8|6"]);
  assert.deepEqual(noGrade.items[0].warnings, ["inox không ghi mác 201/304"]);
  const noMaterial = read("Inox 304 dày 3mm, SL: 2", "Inox 304 dày 5mm, SL: 1", "BÍCH QUAY , SL:11, DÀY 12MM", "sl6", "sl6");
  assert.deepEqual(noMaterial.items.map(line), ["INOX 304|3|2", "INOX 304|5|1", "INOX 304|12|11"]);
  assert.deepEqual(noMaterial.items[2].warnings, ["không ghi vật liệu, tạm lấy INOX 304"]);
  assert.deepEqual(noMaterial.warnings, ["Bỏ qua «sl6» (2 chỗ): không đọc được độ dày"]);
  assert.deepEqual(read("SL 20c\ndày 25").items[0].warnings, ["không ghi vật liệu, tạm lấy THÉP CT3"]);
  assert.deepEqual(read("inox dày 5-6mm, SL: 40 chiếc").items[0].warnings, ["inox không ghi mác 201/304", "độ dày ghi 5-6mm, tạm lấy 5"]);
});

test("extractDxfTexts: an MTEXT's embedded object does not overwrite its position and height", () => {
  const dxf = ["0", "SECTION", "2", "ENTITIES", "0", "MTEXT", "10", "5", "20", "-7", "40", "100", "1", "THÉP TẤM 3 MM",
    "101", "Embedded Object", "10", "0", "20", "0", "40", "0", "0", "ENDSEC"].join("\n");
  assert.deepEqual(extractDxfTexts(dxf), [{ text: "THÉP TẤM 3 MM", x: 5, y: -7, h: 100 }]);
});

test("combineDrawings: only the same drawing in both formats counts once", () => {
  const inox = (quantity: number) => [{ material: "INOX 304", thickness: 2, quantity }];
  const d = (kind: "dxf" | "dwg", items = inox(2), warnings: string[] = []) => ({ kind, items, warnings });
  const qty = (...drawings: ReturnType<typeof d>[]) => combineDrawings(drawings).items.map((s) => s.quantity);
  assert.deepEqual(qty(d("dxf"), d("dxf"), d("dxf"), d("dxf"), d("dxf")), [10]);
  assert.deepEqual(qty(d("dxf"), d("dwg")), [2]);
  assert.deepEqual(qty(d("dxf"), d("dwg"), d("dwg")), [4]);
  assert.deepEqual(qty(d("dxf", inox(3)), d("dxf", inox(5))), [8]);
  assert.deepEqual(combineDrawings([d("dxf", [], ["a: lỗi"]), d("dwg")]), { items: inox(2), warnings: ["a: lỗi"] });
});

test("decodeDxf picks the codepage for pre-2007 files, from bytes too (DWG output)", () => {
  const old = (ver: string) => Buffer.from(`0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\n${ver}\n9\n$DWGCODEPAGE\n3\nANSI_1252\n0\nENDSEC\n1\nTh\xe9p d\xe0y`, "latin1");
  const view = (buf: Buffer) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  assert.ok(decodeDxf(view(old("AC1018"))).endsWith("Thép dày"));
  assert.ok(decodeDxf(new Uint8Array(old("AC1015"))).endsWith("Thép dày"));
  assert.ok(!decodeDxf(view(old("AC1021"))).endsWith("Thép dày")); // AC1021+ is UTF-8
});
