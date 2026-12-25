# Status

**Phase:** 1, notes. Built and tested in Chromium. On the live site, a PC check of import, Update, quick note, Ctrl+P, problem log and Bin passed. It found one bug, now fixed.

## What works
Vault, folders, editing, reading and source views, properties form, links, tags, aliases, search, command palette, quick switcher, templates, quick notes, problem log with tries, Bin, export and import, hotkeys, tabs and panels on the PC.

## Decided
- Logos are locked: the badge is the app icon and opening screen, the flat crown goes next to the name and on the browser tab
- The phone ask box is on every screen (phase 3). Until then that place holds "Find anything"
- Search reads every note directly instead of keeping an index
- The keyboard test list moved from the top bar to Settings

## Tested
In desktop Chromium at phone and PC sizes, on Cloudflare's local server, with simulated phone typing: `npm run test:screen` and `npm test`.
- One device: edits with no internet, closing right after typing, opening again
- 100 notes opened in three views: zero file changes
- Export, wipe, import: every byte is back. A separate YAML reader (PyYAML) reads all properties
- Renames update links. Deletes can be undone. Notes from the Step 0 version are kept
- 200% text, tap sizes, contrast, labels, keyboard use
- 2,000 notes: see the speed test's output

- Words typed right before a reload, a new address or an update are kept, from a backup copy saved at once

## Not tested
- A power cut right after typing. The backup copy is not promised to be on the disk yet
- The real phone and PC: install, icon shapes, storage, speed, swipes
- The real Samsung keyboard: swipe typing, the mic, picking a note after `[[`, closing Chrome fully
- Opening the export in the real Obsidian app
- A screen reader

## Moved to a later phase
- Pictures and files in notes, and showing one note inside another: phase 2
- Split view: phase 3
- Working straight from a PC folder: phase 5

## Next
Phase 2, sync, after Steven's OK.
