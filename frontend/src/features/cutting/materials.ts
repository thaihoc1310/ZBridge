// Pure helpers shared by the UI and the node tests: keep free of DOM/React imports.

/** Same as the backend name_key: NFC, lowercase, drop everything that is not a letter or digit. */
export function materialKey(name: string) {
  return name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Accent-insensitive search key ("Thép" -> "thep"). */
export function searchKey(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
}

const HUES = [210, 28, 150, 330, 265, 175, 45, 0];

/** Deterministic color per material, readable on both themes. */
export function materialColor(name: string) {
  let hash = 0;
  for (const char of materialKey(name)) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return `hsl(${HUES[hash % HUES.length]} 72% 48%)`;
}
