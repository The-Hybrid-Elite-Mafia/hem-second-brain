# Status

**Phase:** 1, notes. In progress. Step 0 passed: Steven typed on his real phone and saw no problems. He did not mark the nine steps one by one.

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
- On the real Samsung keyboard, nobody has said yet: swipe, the mic, picking a note after `[[`, closing Chrome and coming back
- The real phone and PC: install, icon shapes, storage, speed
- The Cloudflare build and the live site

## Known gaps, planned for phase 1
- Properties are shown but can't be edited
- No folder list, search, rename, delete or export yet
- My Rig and DAW starter notes are not in this public repo. They need a private place to load from

## Next
Finish phase 1, then stop for Steven's OK.
