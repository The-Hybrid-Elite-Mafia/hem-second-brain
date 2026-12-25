import { blankNote } from "./templates";

export const FIRST_NOTE = "Inbox/Keyboard test.md";

const GENERAL = "General knowledge, not tested on your system yet. Change it as you learn.";

const CHECKLISTS: [name: string, tag: string, steps: string[]][] = [
  ["Plugin does not show up", "problem/not-found", [
    "Is the installed format one your DAW supports?",
    "Is it 64-bit, like the DAW?",
    "Is it in a folder the DAW scans?",
    "Rescan. Then look in the DAW's list of failed plugins.",
    "Install the maker's current version again.",
  ]],
  ["Crackles or dropouts", "problem/crackle", [
    "Raise the buffer. If it stops, the computer was running out of time.",
    "Turn off oversampling or HQ mode in the suspect plugin.",
    "Bypass plugins one at a time to find the heavy one.",
    "Check the audio driver and that all sample rates match.",
    "Freeze or bounce heavy tracks.",
  ]],
  ["Crash when loading a plugin or project", "problem/crash", [
    "Load the plugin in an empty project.",
    "If that works, open the song with plugins off and turn them on one by one.",
    "Try the other format, if there is one.",
    "Look for a crash log and save the exact text.",
    "Go back to the last version that worked, if the maker offers it.",
  ]],
  ["Timing is off or playing feels late", "problem/latency", [
    "Look for plugins with high latency, such as linear phase or lookahead.",
    "Bypass them while recording.",
    "Check that the DAW's delay compensation is on.",
    "Compare the reported latency with a bounce test.",
  ]],
  ["License or activation error", "problem/license", [
    "Save the exact message.",
    "Check the maker's service status and your account page.",
    "Update the licence manager.",
    "Contact the maker.",
  ]],
];

/** The first notes on a new device. Nothing about Steven's own setup is in here, because this code is public. */
export function starterNotes(now: Date) {
  const lists = CHECKLISTS.map(([name, tag, steps]) => ({
    path: `Workflows/Checklists/${name}.md`,
    text: blankNote(now, `# ${name}\n\n${GENERAL}\n\n${steps.map((s) => `- [ ] ${s}`).join("\n")}\n`, [tag]),
  }));
  const home = `# Home\n\n## Checklists\n\n${CHECKLISTS.map(([n]) => `- [[${n}]]`).join("\n")}\n\n## Inbox\n\n- [[Keyboard test]]\n`;
  return [
    { path: FIRST_NOTE, text: blankNote(now, "# Keyboard test\n\nType under this line. The list of things to try is in Settings, under Help.\n\n") },
    { path: "Home.md", text: blankNote(now, home) },
    ...lists,
  ];
}
