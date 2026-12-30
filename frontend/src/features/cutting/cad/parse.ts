import { decodeDxf } from "./decode";
import { suggestFromDxf } from "./dxfText";
import type { Reading } from "./dxfText";

/** Read annotations from a local .dxf/.dwg file; never throws (suggestions are best effort). */
export async function suggestFromFile(file: File): Promise<Reading> {
  try {
    const name = file.name.toLowerCase();
    let dxf = "";
    if (name.endsWith(".dxf")) dxf = decodeDxf(await file.arrayBuffer());
    else if (name.endsWith(".dwg")) {
      const { dwgToDxf } = await import("./dwg");
      dxf = await dwgToDxf(await file.arrayBuffer());
    } else return { items: [], warnings: [] };
    const reading = suggestFromDxf(dxf);
    return { ...reading, warnings: reading.warnings.map((warning) => `${file.name}: ${warning}`) };
  } catch {
    return { items: [], warnings: [`Không đọc được ${file.name}: tự nhập việc theo bản vẽ.`] };
  }
}
