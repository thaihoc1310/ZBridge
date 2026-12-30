import { decodeDxf } from "./decode";

// Relative path: the package "exports" map hides the wasm from bare specifiers.
import wasmUrl from "../../../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url";

let libPromise: Promise<import("@mlightcad/libredwg-web").LibreDwg> | null = null;

/** DWG -> DXF text, in the browser. The 7.8 MB wasm is only fetched on first use. */
export async function dwgToDxf(buffer: ArrayBuffer): Promise<string> {
  libPromise ??= import("@mlightcad/libredwg-web").then(async ({ LibreDwg, createModule }) =>
    // locateFile: Vite hashes the wasm name, so the library's own dir lookup would 404.
    LibreDwg.createByWasmInstance(await createModule({ locateFile: () => wasmUrl })),
  ).catch((e) => { libPromise = null; throw e; });
  const out = (await libPromise).dwg_write_dxf(buffer);
  if (!out) throw new Error("dwg-convert");
  // Pre-2007 DWGs come out in their ANSI codepage, not UTF-8 ("Thép" would read "Th�p").
  return typeof out === "string" ? out : decodeDxf(out);
}
