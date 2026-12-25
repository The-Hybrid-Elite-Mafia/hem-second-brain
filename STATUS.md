# Status

**Phase:** 2, sync and links. Built and tested with a stand-in for GitHub. Sync is off until the two keys are in Cloudflare.

## What works
- Phase 1: vault, folders, editing, reading and source views, properties, tags, aliases, search, commands, templates, quick notes, problem log, Bin, export and import, hotkeys, tabs
- Links panel: linked and unlinked mentions, one-tap "Link it"
- Graph: whole vault, near one note, filters, list view, small graph on the PC
- Pictures and PDFs in notes, up to 10 MB each. Notes shown inside notes, in reading view
- Older versions: a week of copies on each device
- Login, sync, picking between two versions, asking before many deletes

## Decided
- Logos are locked: the badge is the app icon and opening screen, the flat crown goes next to the name and on the browser tab
- The phone ask box is on every screen (phase 3). Until then that place holds "Find anything"
- Logins and wrong guesses are kept in a small Cloudflare store (a SQLite Durable Object) that is free and needs no setup
- 5 wrong guesses from one address in 15 minutes, or 50 from everybody in an hour, means waiting. Devices already logged in keep working
- Before the first sync on each device: a backup zip, then a test with a made-up note on its own branch
- Every read checks within the last minute that the notes repo is private, and every write checks right then. If it isn't, nothing goes in or out
- The GitHub key must be a fine-grained one. A key that can open another private repo is refused, when GitHub lets the app see that
- Words that come back after a crash are merged into a newer note. If they clash, they get a note of their own

## Tested
`npm test`, `npm run test:screen`, `npm run test:sync`. Chromium on a computer, phone and PC sizes, made-up notes.
- Check 1: no internet, edit, close, open, nothing lost, syncs later
- Check 2: same line changed on both, both kept, he picks
- 150 rounds of random edits, renames, deletes, lost answers and restarts on two devices: both end the same and no word is gone
- Wrong guesses, repo made public, wrong kind of GitHub key, old saves refused, no key in answers or logs
- Reading from the real notes repo gives the answers the app expects

## Not tested
- Writing to the real GitHub. It needs the key. The app tests it by itself, with a made-up note, before the first sync
- Sync between the real phone and the real PC
- The graph's speed on the real phone
- A power cut right after typing, a screen reader, the export in the real Obsidian app

## Moved to a later phase
- Split view: phase 3
- Working straight from a PC folder: phase 5

## Next
The two keys, then checks 1 and 2 on the real phone and PC. After that, phase 3 when Steven says OK. See PLAN.md.
