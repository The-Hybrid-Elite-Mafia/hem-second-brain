/** The number Git gives a file. Same bytes, same number, so both sides can tell what changed without sending it. */
export async function gitSha(content: string | ArrayBuffer | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content);
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const MAX_FILE = 10 * 1024 * 1024;
const KINDS: [type: string, ends: RegExp, starts: number[]][] = [
  ["image/png", /\.png$/i, [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", /\.jpe?g$/i, [0xff, 0xd8, 0xff]],
  ["image/webp", /\.webp$/i, [0x52, 0x49, 0x46, 0x46]],
  ["image/gif", /\.gif$/i, [0x47, 0x49, 0x46]],
  ["application/pdf", /\.pdf$/i, [0x25, 0x50, 0x44, 0x46]],
];
export const isFileName = (name: string) => KINDS.some(([, ends]) => ends.test(name));
export const typeOf = (name: string) => KINDS.find(([, ends]) => ends.test(name))?.[0];
/** What a file really is, by its first bytes. */
export const realType = (bytes: Uint8Array) => KINDS.find(([, , s]) => s.every((b, i) => bytes[i] === b))?.[0];

export function toBase64(bytes: Uint8Array) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
