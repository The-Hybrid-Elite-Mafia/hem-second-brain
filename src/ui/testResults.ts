export const STEPS = [
  "Type a few lines normally.",
  "Swipe-type a paragraph.",
  "Let autocorrect fix some words, and tap a suggested word.",
  "Use the keyboard's mic for a few sentences.",
  "Hold backspace. Then delete in the middle of a word.",
  "Type [[ and pick a note.",
  "Add bold text and a list, then tap back into the middle of them and type.",
  "Turn the phone sideways and back.",
  "Close Chrome fully and open the page again. Is everything still there?",
];

export type Marks = Record<number, { mark?: "good" | "bad"; note?: string } | undefined>;

/** The text that gets copied. A step nobody marked says so. */
export function results(marks: Marks, facts: string[], now: Date) {
  const rows = STEPS.map((step, i) => {
    const m = marks[i];
    const word = m?.mark === "good" ? "GOOD" : m?.mark === "bad" ? "BAD" : "NOT MARKED";
    return `${i + 1}. ${word} - ${step}${m?.mark === "bad" && m.note?.trim() ? `\n   Problem: ${m.note.trim()}` : ""}`;
  });
  return [`HEM Second Brain keyboard test, ${now.toLocaleString()}`, "", ...rows, "", ...facts].join("\n");
}
