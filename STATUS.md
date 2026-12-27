# Status

**Phase:** 3, HEM Research. Switched on, and in use by Steven. The parts added in 0.5.0 are tested with stand-ins for Claude and the web search. Phase 2, sync, is in use on the real phone, PC and GitHub.

## What works
- Phase 1: vault, folders, editing, reading and source views, properties, tags, aliases, search, commands, templates, quick notes, problem log, Bin, export and import, hotkeys, tabs
- Links panel: linked and unlinked mentions, one-tap "Link it"
- Graph: whole vault, near one note, filters, list view, small graph on the PC
- Pictures and PDFs in notes, up to 10 MB each. Notes shown inside notes, in reading view
- Older versions: a week of copies on each device
- Login, sync, picking between two versions, asking before many deletes

- HEM Research, plugin: finds the plugin, reads the maker's manual, lists every control, checks reviews, forums, measurements and videos, and lists what it couldn't find. Save as a plugin note, or copy whole
- Online manuals made of many pages: every page is read, up to 120, at no search cost
- Bundles: a list of modules to tick. Each one gets its own job, report and build sheet
- HEM Research, question: a straight answer to an everyday question
- HEM Research, problem: finds fixes, says who each one worked for, and says so when nobody has a real one
- MAKE MY BUILD SHEET: building instructions for a HEM version, made from a finished plugin report
- CLONE: a plugin, app, website or game. It studies what the original does and writes the full build sheet by itself. For a plugin it is the plugin research and the build sheet in one go. Claude Code does the building, from the sheet
- Hybrid's Private Folder: every clone is saved there by itself, by one device. The folder can't be renamed, moved or deleted
- A count of every Claude dollar and web search this app uses, with stops for one job, the day and the month

## Decided
- The AI never decides what is true. It has to give the exact words behind each fact, and the server throws out a fact when those words, or a number in it, aren't on the page
- The server gives the marks: from the maker only when it's the maker's own site or manual, measured only when someone says they measured it. Users in a maker's own forum are not the maker
- The model, its prices and every limit are in one file, `server/settings.ts`
- The most a call can cost is set aside before it goes out, so nothing can slip past the monthly stop. Steven picks it in Settings: $25, $50 or $75. It starts at $50
- Research runs on the server in small saved steps, so a locked phone doesn't stop it
- Only the typed words go to the web search. My Rig and notes go only to Claude, only for problems, and never when marked `ai_access: never`
- Knobs on a build sheet keep their normal names, such as Threshold and Mix. Only the plugin gets a HEM name, and only a knob name its maker made up is swapped for one of ours. The other company's names are taken out of the plans
- A build sheet builds the plugin the way it comes from its maker: same controls, ranges and starts, no presets. What the manual doesn't give is neutral and marked "our choice"
- Numbers nobody published are never filled in. The server takes made-up ones out of the plan, and the sheet lists them as "set by testing"
- Numbers the manual gives always stay, however they are spelled
- Controls on a bigger plugin's overview page or in its chain are left off a module's sheet, with the reason
- Names, ranges and starts are settled first, and every later step has to use them. The plans call a control by its number, and the app puts its one name in
- Before a sheet is shown it is checked for contradictions: one name, one range, one start and one place in the signal path for each control. What can't be settled is at the top of the sheet as NOT READY TO BUILD. The app runs the same check on older sheets when they are opened
- Prices and licences stay off build sheets. A sidechain is only there when the research found one
- The thin report warning only comes up when a main control has no range. Shared controls such as Mix and Pan get the usual range
- A build sheet's control list is copied from the report by the app, not written by the AI, so none can go missing
- Notes in the private folder never go to Claude or the web search, whatever their own setting says. The lock is not a password: whoever can open the app can open the folder
- A plugin that was already researched is not paid for again when it is cloned. An old build sheet is only reused when it passes the check. A failing one is called that, and MAKE A NEW BUILD SHEET uses the same research, with the cost shown first
- A new sheet that fails the check is repaired up to 4 times. What is still wrong after that is listed at the top, and it isn't put in the private folder by itself
- A new sheet goes into the old one's note. The old text is under Older versions of this note
- A clone is our own version: no code, names, logo, artwork or texts from the original, no way around a login, payment or copy protection, and closed plugins are never opened up. Public source code may be read for ideas, never copied, and every project read is listed
- A note and a template can have the same name. Links go to the note
- Logos are locked: the badge is the app icon and opening screen, the flat crown goes next to the name and on the browser tab
- The phone ask box is on every screen, with Find next to it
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

- Research: made-up facts, controls and numbers thrown out, orders hidden in a page ignored, every limit and key error, stop and go on, double taps, no private words in a search
- Real manuals from FabFilter, Waves and Universal Audio are read page by page

## Not tested
- CLONE for an app, website or game with the real Claude and the real web search
- The 0.7.0 and 0.9.0 build sheet steps with the real Claude. The check was run on the first real sheet, and found the mistakes Steven found in it
- How right a report is: three real plugins, every control checked against the manual, still to do
- Whether a big manual fits in Cloudflare's free computing time. If it doesn't, the search service reads it instead
- The graph's speed on the real phone
- A power cut right after typing, a screen reader, the export in the real Obsidian app

## Moved to a later phase
- Split view: not in Steven's phase 3, so phase 4
- Follow-up questions, quick and deep modes, and tables from the old plan: replaced by the two research jobs
- Working straight from a PC folder: phase 5

## Next
One real build sheet, then three real plugins and one real build sheet. See PLAN.md.
