/** Splits a note into its properties block (kept byte for byte) and the text under it. */
export function splitNote(text: string): { head: string; body: string } {
  const m = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? { head: m[0], body: text.slice(m[0].length) } : { head: "", body: text };
}

export const titleOf = (path: string) => path.replace(/^.*\//, "").replace(/\.md$/i, "");
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** Characters that break links in Obsidian or are not allowed in Windows file names. */
export const isGoodName = (name: string) =>
  name.trim() !== "" &&
  name === name.trim() &&
  name.length <= 120 &&
  !name.startsWith(".") &&
  // eslint-disable-next-line no-control-regex
  !/[#|^:<>"/\\?*[\]\u0000-\u001f]|%%|\.$/.test(name) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name);

/** Turns any text into a name that is allowed, or "" if nothing is left. */
export function safeName(text: string, max = 80) {
  const s = text
    // eslint-disable-next-line no-control-regex
    .replace(/[#|^:<>"/\\?*[\]\u0000-\u001f]|%%/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .replace(/^[. ]+|[. ]+$/g, "");
  return isGoodName(s) ? s : "";
}

/** [[Note#Part|shown]]. `note` is empty for a link inside the same note. */
export function linkTarget(inside: string) {
  const m = /^([^#|\\]*)(?:#([^|\\]*))?(?:\\?\|(.*))?/.exec(inside)!;
  return { note: m[1]!.trim(), part: m[2]?.trim() || undefined, shown: m[3]?.trim() || undefined };
}
