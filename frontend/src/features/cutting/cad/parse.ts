import { decodeDxf } from "./decode";
import { extractDxfTexts } from "./dxfText";
import { suggestFromTexts, type Reading } from "./labels";

/** `ai`: present when the label reader is unsure; asks the AI to read the drawing (null if it cannot). */
export type FileReading = Reading & { ai?: () => Promise<Reading | null> };

/** Read annotations from a local .dxf/.dwg file; never throws (suggestions are best effort). */
export async function suggestFromFile(file: File): Promise<FileReading> {
  try {
    const name = file.name.toLowerCase();
    let dxf = "";
    if (name.endsWith(".dxf")) dxf = decodeDxf(await file.arrayBuffer());
    else if (name.endsWith(".dwg")) {
      const { dwgToDxf } = await import("./dwg");
      dxf = await dwgToDxf(await file.arrayBuffer());
    } else return { items: [], warnings: [] };
    const texts = extractDxfTexts(dxf);
    const named = (reading: Reading) => ({ ...reading, warnings: reading.warnings.map((warning) => `${file.name}: ${warning}`) });
    const reading = suggestFromTexts(texts);
    const { needsAi, readWithAi } = await import("./ai");
    if (!needsAi(reading, texts)) return named(reading);
    return { ...named(reading), ai: async () => { const better = await readWithAi(file.name, dxf, texts); return better && named(better); } };
  } catch {
    return { items: [], warnings: [`Không đọc được ${file.name}: tự nhập việc theo bản vẽ.`] };
  }
}
