<img src="icon.svg" width="90" alt="Yapnook logo">

# Yapnook

A small invite-only social app: **https://yapnook.yeeter.workers.dev**

- Shared feed with accounts, photos, polls, #tags, reactions, replies, reposts and saves
- [7TV](https://7tv.app) emotes: the global set, plus search or paste a link to add more
- Search, trending tags, profiles, light and dark themes
- Side taskbar on desktop, bottom bar on mobile
- Spotify playlist player
- The first account is the admin, who can pin and delete anything

## How it works

`worker/worker.js` is a Cloudflare Worker (`yapnook`) with a D1 database (`yapnook-db`, see `worker/schema.sql`). It serves the page files from this repo's `main` branch, so page changes go live on push, after a few minutes of caching. Changes to the Worker itself need a redeploy. `INVITE_CODE` is a Worker secret.
