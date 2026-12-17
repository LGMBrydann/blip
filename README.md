# Blip

A small invite-only social app: https://blip.yeeter.workers.dev

- Shared feed with accounts, photos, polls, #tags, reactions, replies, reposts, saves
- Search, trending tags, profiles, light/dark theme
- The first account is the admin (can pin and delete anything)

`worker/worker.js` is the Cloudflare Worker (API, D1 database). It serves the page files from `main`, so page changes go live on push. Changes to the Worker itself need a redeploy. `INVITE_CODE` is a Worker secret.
