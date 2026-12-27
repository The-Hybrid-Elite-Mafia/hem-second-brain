# Plan

| Phase | What | State |
|---|---|---|
| 0 | Typing on the phone, installed app | Done |
| 1 | Notes | Done |
| 2 | Sync, links, graph, pictures, older versions | Built. Waiting for the two keys |
| 3 | Web research (below) | Not started. Needs Steven's OK |
| 4 and 5 | See the full plan | Not started |

## Phase 3: web research

This is the main reason for the app. It searches the internet and brings back answers. It does not look through GitHub code. It may use My Rig and notes to make an answer fit.

### Job 1: plugin research (the big one)

Give it a plugin name, get one full report:

- What it does, and the hardware it is based on
- Every knob, button, switch, mode and meter: what it does, its range and its default
- The signal flow, in order
- How it works inside, as far as that is published
- Latency, formats, versions, price
- What people love, what they hate, and the settings they really use
- Links to the manual, the maker's page and good videos

Rules:

- Read the maker's real manual first
- A link on every fact, marked as from the maker, measured, or a guess
- List what it could not find
- Never make anything up
- If the name isn't clear, ask
- Save as a plugin note, with one tap to copy the whole thing

### Job 2: problems

Type a problem. It looks for fixes on the web and gives them in plain words with links. It says which ones people proved, and says so if nobody has a real fix.

### MAKE MY BUILD SHEET

A button after a plugin report. It turns the research into one full set of building instructions for a HEM version, to paste into Claude Code.

- Every control of the original, none dropped and none combined: what it does, range, default, steps, units
- The signal path in order, modes, meters, latency, sidechain, mono and stereo
- How to build each part from published methods, with links
- What is from the maker, what was measured, and one list of guesses marked ASSUMED
- The tests that prove it works, and what only listening can settle
- The HEM rules: own name, look and code, never the other company's; C++23 on the Hybrid Core, no JUCE; VST3 and standalone with ASIO; knobs start at zero unless one needs a set value; a real engine behind every control
- One tap to copy it all, saved with the plugin note
- Test: one real sheet, shown to Steven

### CLONE

A button on Home and in HEM Research. Type the name of a plugin, app, website or game.

- It lists everything the original does, with the exact words behind each thing, and writes the build sheet
- Every feature has a build step and a test, or the sheet says NOT READY TO BUILD
- It is saved in Hybrid's Private Folder by itself
- Claude Code builds it from the sheet. The app can't make a finished plugin or a Setup.exe itself

### Test before it counts as done

- Three real plugins, every knob checked against the maker's manual
- Tell Steven how many were right, wrong and missed
- Tell him about how much one report costs out of his monthly credits
