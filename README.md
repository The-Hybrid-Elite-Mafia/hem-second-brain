# HEM Second Brain

A private notes and research app for plugins, DAWs and studio problems. Notes are plain `.md` files.

This repo holds only the app. It never holds notes, keys or real questions. Current state: [STATUS.md](STATUS.md).

- `npm run dev` runs it locally. `npm run build` checks for keys, checks types, runs the unit tests and builds.
- `npx wrangler dev --port 8788` then `npm run test:screen` clicks through the built app in Chromium.
- `npm run test:sync` syncs a made-up phone and PC through the real server code and a stand-in for GitHub.
- `server/` is the small server part: login, and the only way to the private notes repo.
- `server/desk.ts` runs the research jobs. The model, prices and limits are in `server/settings.ts`. `node tests/sync/research.mjs` and `node tests/screen/research.mjs` test them with stand-ins, so no credits are used.
- `src/device/` is the only place that touches the device. A Windows or Android wrapper replaces that folder.
- Package licences: `public/licenses.txt`, made by `node scripts/licenses.mjs`.
