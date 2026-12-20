import { decodeDxf } from "./decode";
import { suggestFromDxf } from "./dxfText";
import type { Suggestion } from "./dxfText";

/** Read annotations from a local .dxf/.dwg file; never throws (suggestions are best effort). */
export async function suggestFromFile(file: File): Promise<Suggestion[]> {
  try {
    const name = file.name.toLowerCase();
    if (name.endsWith(".dxf")) return suggestFromDxf(decodeDxf(await file.arrayBuffer()));
    if (name.endsWith(".dwg")) {
      const { dwgToDxf } = await import("./dwg");
      return suggestFromDxf(await dwgToDxf(await file.arrayBuffer()));
    }
  } catch {
    /* unreadable drawing: the form just shows no suggestions */
  }
  return [];
}
