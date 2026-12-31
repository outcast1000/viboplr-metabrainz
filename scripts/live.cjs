#!/usr/bin/env node
// Run the plugin against the REAL ListenBrainz, the way the worker would. Not
// part of `npm test`: it needs the network.
//
//   node scripts/live.cjs                         # a fixed set of songs, exit 1 when the service changed
//   node scripts/live.cjs "Pearl Jam" "Black"     # one song, full answers
const { loadPlugin } = require("../test/harness/sandbox");
const { makeHost } = require("../test/harness/host");
const manifest = require("../manifest.json");

const host = makeHost();
host.api.log = (level, message) => console.error(`[${level}] ${message}`);
host.api.network.fetch = async (url, init) => {
  const u = new URL(url);
  if (!manifest.permissions.includes("network:" + u.hostname)) throw new Error("not in the manifest: " + u.hostname);
  const r = await fetch(url, { headers: init.headers, signal: AbortSignal.timeout(init.timeoutMs) });
  const text = await r.text();
  return { status: r.status, headers: Object.fromEntries(r.headers), text: async () => text, json: async () => JSON.parse(text) };
};
const plugin = loadPlugin();
plugin.activate(host.api);

// [artist, title, similar songs expected, tags expected] — null: either is fine.
const SONGS = [
  ["Pearl Jam", "Black", true, true],
  ["Björk", "Joga", true, true],
  ["The Replacements", "Kiss Me on the Bus - 2008 Remaster", true, true],
  ["Replacements", "Bastards of Young", null, true],
  ["Queen & David Bowie", "Under Pressure", true, true],
  ["Queen", "Under Pressure", true, true],
  ["Rihanna", "Umbrella (feat. JAY-Z)", true, true],
  ["Daft Punk", "Get Lucky (feat. Pharrell Williams)", true, true],
  ["Τρύπες", "Γιορτή", null, true],
  ["ΜΑΝΩΛΗΣ ΑΓΓΕΛΟΠΟΥΛΟΣ", "ΟΤΑΝ ΑΚΟΥΩ ΤΗ ΒΡΟΧΗ", null, null],
  ["Goat, MC Yallah", "Nimerudi", null, null],
  ["Crumb", "Part III", true, true],
  ["Nosuchartistzz", "Nosuchsongqq", false, false],
];

async function one(artist, title) {
  const entity = { kind: "track", id: 0, name: title, artistName: artist };
  return Promise.all([host.info.similar_tracks(entity), host.info.track_tags(entity)]);
}

(async () => {
  const [artist, title] = process.argv.slice(2);
  if (artist && title) {
    console.log(JSON.stringify(await one(artist, title), null, 2));
  } else {
    let bad = 0;
    for (const [a, t, wantSimilar, wantTags] of SONGS) {
      const started = Date.now();
      const [s, g] = await one(a, t);
      const ok = [[s, wantSimilar], [g, wantTags]].every(([out, want]) => out.status !== "error" && (want === null || (out.status === "ok") === want));
      if (!ok) bad++;
      const names = (list) => (list || []).slice(0, 4).map((x) => x.name + (x.subtitle ? ` (${x.subtitle})` : "")).join(", ");
      console.log(`${ok ? "ok  " : "FAIL"} ${a} – ${t}  ${Date.now() - started}ms\n       similar: ${s.status} ${s.value ? s.value.items.length : ""} ${names(s.value && s.value.items)}\n       tags: ${g.status} ${names(g.value && g.value.tags)} | artist: ${names(g.value && g.value.artistTags)}`);
    }
    const next = await host.autoContinue({ current: { title: "Black", artistName: "Pearl Jam" }, sessionSeed: null, recent: [], formatFilter: null, count: 5 });
    console.log("auto-continue after Black:", (next || []).map((x) => `${x.title} (${x.artist_name})`).join(", ") || "nothing");
    if (!next) bad++;
    if (bad) process.exitCode = 1;
  }
  await plugin.deactivate();
})();
