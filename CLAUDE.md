# CLAUDE.md

Viboplr plugin `metabrainz` ("MetaBrainz"). Plugin = `index.js` (a function body returning
`{ activate, deactivate, _testHooks }`) + `manifest.json`. Worker runtime (`"runtime": "worker"`): no `fetch`, only
`api.network.fetch`, and only to the hosts in `permissions`.

## Rules

- **No token, no account.** `popularity/top-recordings-for-artist` and `metadata/lookup` answer 401 without a user token.
  A 200 can be a cached copy for a famous artist: test with less common ones. Don't use such an endpoint without the
  owner's say, and never work around the 401.
- **Don't call MusicBrainz.** Its search answers 503 most of the time. The labs lookups replace it, and ListenBrainz's
  `metadata/recording?inc=tag` carries MusicBrainz's tags.
- **Song by artist and title.** `acr-lookup` (exact, folded) first, then `recording-search`, which ranks covers beside
  the song: a result counts only when `titleKey` is equal and `sameArtist` holds.
- **Compare songs with `sameSong`, never by key equality:** credits differ ("Queen" / "Queen & David Bowie").
- **An exact hit can be a recording nobody plays.** With nothing similar, `similarOrAlternates` tries the song's others.
- **Auto-continue has 15s in the host**; `within` keeps the answer under it and lets late work fill the memory.
- **The edition rule is Vibo's** (`stripEdition` ports `src/utils/normalize.ts` there). "Live", "Mono", "Demo" are
  different recordings.
- **A failure is never "nothing found".** Errors throw, reach the host as `{ status: "error", message }`, and are not
  remembered. Only an answered search with no match is stored as a miss (a week).
- **Be a good client:** the User-Agent names the plugin and site, two requests at once, `pause()` on 429/503/401, no
  retry loops. Ask only when the user or the host asks; don't look up every song played.
- **The labs endpoints are experimental.** `getList` refuses an answer that isn't a list, so a changed API shows as an
  error. `node scripts/live.cjs` tells.
- `track_tags` must carry `artistTags` (tag suggestions for several songs of one artist use only those).
- `VERSION` in `index.js` must equal the manifest's; `scripts/bump.sh` changes both.

## Issue workflow (/issue)

- **Read first:** the rules above.
- **Setup:** nothing to install.
- **Rules easy to miss:** a changed behaviour needs a `CHANGELOG.md` line and, when it changes what is sent, the README.
- **Gate:** `npm run check`, `npm test` (CI runs both); `node scripts/live.cjs` (local only, needs the network) when a
  request or its parsing changes.
- **Manual checks:** the Similar Tracks tab, tag suggestions, the auto-continue Similar slider, radio from hints, in Vibo.
- **Risks:** song matching; anything that adds requests.
