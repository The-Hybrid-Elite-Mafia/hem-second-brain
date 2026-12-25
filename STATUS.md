# Status

**Phase:** Step 0, the phone keyboard test. Built. Waiting for the test on the real phone.

## Decided
- Logos are locked: the badge is the app icon and opening screen, the flat crown goes next to the name and on the browser tab
- The phone ask box is on every screen, as in the plan (phase 3)

## Tested
In desktop Chromium at phone and PC sizes, on Cloudflare's local server, with simulated phone typing:
- Words built letter by letter, autocorrect swaps, whole-word (swipe style) input, backspace, edits inside a word
- `[[` suggestions, bold, lists, headings, checkboxes, tags, undo and redo
- Turning the screen, a half-height screen, closing right after typing, no internet
- Opening notes changes no file. A second tab waits. Marks and copied results
- 200% text, tap sizes, contrast, keyboard only

Unit tests: note files, saving, failed saves, starter notes, key check.

## Not tested
- A real Samsung keyboard: swipe, autocorrect, its mic, held backspace
- The real phone and PC: install, icon shapes, storage, speed
- The Cloudflare build and the live site

## Known gaps, planned for phase 1
- Properties are shown but can't be edited
- No folder list, search, rename, delete or export yet
- My Rig and DAW starter notes are not in this public repo. They need a private place to load from

## Next
Steven tries the nine steps. Phase 1 starts only after his OK.
