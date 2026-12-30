/** DXF bytes -> text. Files older than AC1021 use the $DWGCODEPAGE codepage, newer ones are UTF-8. */
export function decodeDxf(bytes: ArrayBuffer | Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 4096));
  const version = /\$ACADVER\s+1\s+(AC\d+)/.exec(head)?.[1];
  const page = /\$DWGCODEPAGE\s+3\s+ANSI_(125\d)/i.exec(head)?.[1];
  if (version && version < "AC1021" && page) {
    try {
      return new TextDecoder(`windows-${page}`).decode(bytes);
    } catch {
      /* unknown label in this runtime: fall through to UTF-8 */
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}
