# HEM Second Brain

A private notes and research app for plugins, DAWs and studio problems. Notes are plain `.md` files.

This repo holds only the app. It never holds notes, keys or real questions. Current state: [STATUS.md](STATUS.md).

- `npm run dev` runs it locally. `npm run build` checks for keys, checks types, runs the unit tests and builds.
- `npx wrangler dev --port 8788` then `npm run test:screen` clicks through the built app in Chromium.
- `src/device/` is the only place that touches the device. A Windows or Android wrapper replaces that folder.
- Package licences: `public/licenses.txt`, made by `node scripts/licenses.mjs`.
