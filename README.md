# MetaBrainz for Vibo

A [Vibo](https://viboplr.com) plugin: similar songs, auto-continue suggestions and community tags from
[ListenBrainz](https://listenbrainz.org) and [MusicBrainz](https://musicbrainz.org). No account needed.

## What it adds

- **Similar Tracks** on song pages: what ListenBrainz listeners play in the same sessions. Less common songs often have none.
- **Similar picks for auto-continue** (Settings → Playback → Auto-continue → Similar). The songs are named, not streamed,
  so a source plugin such as yt-dlp has to find the ones you don't own; without one, only songs in your library are picked.
- **Community tags**: suggestions in every tag editor, and hints for radio from a song or artist you don't own.

Not here: artist top songs and listen counts. ListenBrainz asks for a user token for those.

## What it sends

The artist and title of a song, to ListenBrainz, when you open its page, edit its tags, start a radio for a song and
artist you don't own, or when auto-continue asks for something similar. Nothing about you or your library.

## Development

```
npm test                                    # unit tests, no dependencies
npm run check                               # syntax
node scripts/live.cjs                       # a set of songs against the real service
node scripts/live.cjs "Pearl Jam" "Black"   # one song, full answers
```

Release: `scripts/bump.sh <patch|minor|major>`, fill in `CHANGELOG.md`, commit, then push the tag `vX.Y.Z`. The Release
workflow signs, packages and publishes it, and needs the `TAURI_SIGNING_PRIVATE_KEY` secret (the plugin-signing key).

## Data

ListenBrainz data is CC0. Tags come from MusicBrainz, whose tags and genres are
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/). Both are projects of the
[MetaBrainz Foundation](https://metabrainz.org). This plugin isn't affiliated with it.
