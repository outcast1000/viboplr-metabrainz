const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPlugin } = require("./harness/sandbox");
const { makeHost } = require("./harness/host");
const manifest = require("../manifest.json");
const fx = require("./fixtures");

const track = (artistName, name) => ({ kind: "track", id: 0, name, artistName });
const black = track("Pearl Jam", "Black");

function routes(over = {}) {
  return (u) => {
    if (u.pathname.startsWith("/acr-lookup")) return "acr" in over ? over.acr : fx.acr;
    if (u.pathname.startsWith("/recording-search")) return "search" in over ? over.search : [];
    if (u.pathname.startsWith("/similar-recordings")) return "similar" in over ? over.similar : fx.similar;
    if (u.pathname.startsWith("/1/metadata/recording")) return "tags" in over ? over.tags : fx.tags;
    return undefined;
  };
}

function start(over, opts = {}) {
  const host = makeHost({ route: routes(over), ...opts });
  const plugin = loadPlugin();
  plugin.activate(host.api);
  return Object.assign(host, { plugin, paths: () => host.requests.map((r) => r.url.pathname.split("/").filter((p) => p && p !== "json" && p !== "1")[0]) });
}

const { titleKey, stripEdition, sameArtist } = loadPlugin()._testHooks;

test("the User-Agent version is the manifest's, and only manifest hosts are asked", async () => {
  assert.equal(loadPlugin()._testHooks.version, manifest.version);
  const h = start();
  await h.info.similar_tracks(black);
  await h.info.track_tags(black);
  assert.ok(h.requests.length >= 3);
  for (const r of h.requests) {
    assert.ok(manifest.permissions.includes("network:" + r.url.hostname), r.url.hostname);
    assert.match(r.init.headers["User-Agent"], /^Viboplr-MetaBrainz\/\d/);
    assert.ok(r.init.timeoutMs > 0);
  }
});

test("titles: edition tags go, other versions stay different", () => {
  assert.equal(stripEdition("Kiss Me on the Bus - 2008 Remaster"), "Kiss Me on the Bus");
  assert.equal(stripEdition("Song (Remastered 2009) [Explicit]"), "Song");
  assert.equal(titleKey("Jóga"), titleKey("JOGA"));
  assert.equal(titleKey("ΔΡΟΜΟΣ"), titleKey("Δρόμος"));
  assert.equal(titleKey("Rock & Roll"), titleKey("Rock and Roll"));
  assert.notEqual(titleKey("Black"), titleKey("Black (Live)"));
  assert.notEqual(titleKey("Song - 2009 Remaster - Mono"), titleKey("Song"));
});

test("artists: a shared credit matches, a different artist doesn't", () => {
  assert.ok(sameArtist("Replacements", "The Replacements"));
  assert.ok(sameArtist("Queen", "Queen & David Bowie"));
  assert.ok(sameArtist("Goat, MC Yallah", "Goat"));
  assert.ok(sameArtist("Goat, MC Yallah", "Goat feat. MC Yallah"));
  assert.ok(sameArtist("MC Yallah & Goat", "Goat + MC Yallah"));
  assert.ok(!sameArtist("Queen & David Bowie", "Queen + Adam Lambert"));
  assert.ok(!sameArtist("Jack Cookson", "Replacements"));
  assert.ok(!sameArtist("Pearl", "Pearl Jam"));
  assert.ok(!sameArtist("!!!", "???"));
});

test("a song: the exact lookup gets the title without its edition tag, the search the same", async () => {
  const h = start({ acr: [], search: fx.busSearch });
  const out = await h.info.similar_tracks(track("The Replacements", "Kiss Me on the Bus - 2008 Remaster"));
  assert.equal(out.status, "ok");
  assert.equal(h.requests[0].url.searchParams.get("recording_name"), "Kiss Me on the Bus");
  assert.equal(h.requests[1].url.searchParams.get("query"), "The Replacements Kiss Me on the Bus");
  assert.equal(h.requests[2].url.searchParams.get("recording_mbids"), fx.BUS);
});

test("search: covers are passed over, and only covers is a miss", async () => {
  const h = start({ acr: [], search: fx.coversFirst });
  await h.info.similar_tracks(track("Replacements", "Bastards of Young"));
  assert.equal(h.requests[2].url.searchParams.get("recording_mbids"), "right");
  const none = start({ acr: [], search: fx.coversFirst.slice(0, 2) });
  assert.deepEqual(await none.info.similar_tracks(track("Replacements", "Bastards of Young")), { status: "not_found" });
});

test("similar songs: best first as a share of the best, no repeats, never the song itself", async () => {
  const out = await start().info.similar_tracks(black);
  assert.deepEqual(out.value.items, [
    { name: "Black Hole Sun", subtitle: "Soundgarden", value: 100, libraryKind: "track" },
    { name: "Come as You Are", subtitle: "Nirvana", value: 50, libraryKind: "track" },
  ]);
  assert.equal(out.value._meta.providerName, "ListenBrainz");
});

test("tags: song before album, votes first, stray single votes dropped, artist's apart", async () => {
  const { value } = await start().info.track_tags(black);
  assert.deepEqual(value.tags.map((t) => t.name), ["grunge", "alternative rock", "hard rock"]);
  assert.deepEqual(value.artistTags.map((t) => t.name), ["grunge", "alternative rock", "seattle", "art rock"]);
  assert.equal(value.suggestable, true);
});

test("tags: single votes are kept when there is nothing better; none at all is not_found", async () => {
  const only = (tag) => start({ tags: { [fx.BLACK]: { tag } } }).info.track_tags(black);
  const out = await only({ artist: [{ count: 1, tag: "greek" }], recording: [], release_group: [] });
  assert.deepEqual([out.value.tags.length, out.value.artistTags[0].name], [0, "greek"]);
  assert.deepEqual(await only({ artist: [], recording: [], release_group: [] }), { status: "not_found" });
});

test("a lookup is remembered across restarts, a miss included", async () => {
  const h = start({ acr: [] });
  assert.equal((await h.info.track_tags(black)).status, "not_found");
  assert.deepEqual(h.paths(), ["acr-lookup", "recording-search"]);
  await h.plugin.deactivate();
  const again = start({}, { store: h.store });
  assert.equal((await again.info.track_tags(black)).status, "not_found");
  assert.equal(again.requests.length, 0);
  // A week later the miss is asked again.
  h.store.lookups[0][1].at -= 8 * 24 * 60 * 60 * 1000;
  const later = start({}, { store: h.store });
  assert.equal((await later.info.track_tags(black)).status, "ok");
  await later.plugin.deactivate();
});

test("two askers at once share the lookup", async () => {
  const h = start();
  await Promise.all([h.info.similar_tracks(black), h.info.track_tags(black)]);
  assert.equal(h.paths().filter((p) => p === "acr-lookup").length, 1);
  await h.plugin.deactivate();
});

test("a failure is an error, never a remembered miss", async () => {
  for (const acr of [{ status: 500 }, { status: 401 }, { status: 200, body: { oops: true } }]) {
    const h = start({ acr });
    const out = await h.info.similar_tracks(black);
    assert.equal(out.status, "error");
    assert.ok(out.message);
    await h.plugin.deactivate();
    assert.equal(h.store.lookups, undefined);
  }
});

test("asked to slow down, the plugin stops asking until the wait is over", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
  let busy = true;
  const h = start({ get acr() { return busy ? { status: 429, headers: { "retry-after": "30" } } : fx.acr; } });
  assert.match((await h.info.similar_tracks(black)).message, /busy/);
  busy = false;
  assert.equal((await h.info.similar_tracks(black)).status, "error");
  assert.equal(h.requests.length, 1);
  t.mock.timers.tick(31000);
  assert.equal((await h.info.similar_tracks(black)).status, "ok");
  await h.plugin.deactivate();
});

test("no more than two requests at once, and every one is served", async () => {
  const h = start({ acr: [], search: [] });
  let now = 0;
  let most = 0;
  const real = h.api.network.fetch;
  h.api.network.fetch = async (...a) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setImmediate(r));
    try { return await real(...a); } finally { now--; }
  };
  const outs = await Promise.all(Array.from({ length: 8 }, (_, i) => h.info.track_tags(track("A" + i, "T"))));
  assert.equal(most, 2);
  assert.ok(outs.every((o) => o.status === "not_found"));
  assert.equal(h.requests.length, 16);
  await h.plugin.deactivate();
});

const ask = (over = {}) => ({ current: { title: "Black", artistName: "Pearl Jam" }, sessionSeed: null, recent: [], formatFilter: null, count: 8, ...over });

test("auto-continue: similar songs by name, recent ones left out", async () => {
  const h = start();
  const all = await h.autoContinue(ask());
  assert.deepEqual(all.map((s) => s.title).sort(), ["Black Hole Sun", "Come as You Are"]);
  const left = await h.autoContinue(ask({ recent: [{ title: "Black Hole Sun - 2014 Remaster", artistName: "SOUNDGARDEN" }] }));
  assert.deepEqual(left, [{ title: "Come as You Are", artist_name: "Nirvana", album_title: "Nevermind" }]);
  assert.deepEqual(h.logs, []);
  await h.plugin.deactivate();
});

test("auto-continue: the session's first song stands in when the current one has nothing similar", async (t) => {
  t.mock.method(Math, "random", () => 0.9);
  const h = makeHost({
    route: (u) => {
      const title = u.searchParams.get("recording_name");
      if (u.pathname.startsWith("/acr")) return [{ recording_mbid: title === "Black" ? "none" : "seed" }];
      return u.searchParams.get("recording_mbids") === "seed" ? fx.similar : [];
    },
  });
  const plugin = loadPlugin();
  plugin.activate(h.api);
  const out = await h.autoContinue(ask({ sessionSeed: { title: "Alive", artistName: "Pearl Jam" } }));
  assert.ok(out.length > 0);
  assert.ok(!out.some((s) => /^Black( \(|$)/.test(s.title)), "never the song playing");
  await plugin.deactivate();
});

test("auto-continue: null for video, a nameless song or a failure", async () => {
  const h = start();
  assert.equal(await h.autoContinue(ask({ formatFilter: "video" })), null);
  assert.equal(await h.autoContinue(ask({ current: { title: "Black", artistName: null } })), null);
  assert.equal(h.requests.length, 0);
  assert.equal(await start({ acr: { status: 500 } }).autoContinue(ask()), null);
});

test("auto-continue: without a source plugin, only songs in the library", async () => {
  const h = start({}, { plugins: [], owned: ["Come as You Are"] });
  assert.deepEqual((await h.autoContinue(ask())).map((s) => s.title), ["Come as You Are"]);
  assert.equal(await start({}, { plugins: [] }).autoContinue(ask()), null);
  await h.plugin.deactivate();
});

test("auto-continue answers before the host's 15 seconds, and keeps what came late", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000000 });
  const h = start();
  const real = h.api.network.fetch;
  let release;
  const gate = new Promise((r) => { release = r; });
  h.api.network.fetch = async (...a) => { await gate; return real(...a); };
  let answer = "waiting";
  h.autoContinue(ask({ sessionSeed: { title: "Alive", artistName: "Pearl Jam" } })).then((a) => { answer = a; });
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  for (let i = 0; i < 14; i++) { await settle(); t.mock.timers.tick(1000); }
  await settle();
  assert.equal(answer, null);
  release();
  await settle();
  const asked = h.requests.length;
  assert.ok((await h.autoContinue(ask())).length > 0);
  assert.equal(h.requests.length, asked);
});

test("a guest named in the title doesn't hide the song", async () => {
  assert.equal(titleKey("Umbrella (feat. JAY-Z)"), "umbrella");
  assert.equal(titleKey("Get Lucky ft. Pharrell Williams - 2013 Remaster"), "getlucky");
  assert.equal(titleKey("Song [Featuring X] (Live)"), titleKey("Song (Live)"));
  assert.equal(titleKey("The Feat of Strength"), "thefeatofstrength");
  const h = start({ acr: [], search: [{ recording_mbid: "u", recording_name: "Umbrella", artist_credit_name: "Rihanna feat. JAY‐Z" }] });
  assert.equal((await h.info.similar_tracks(track("Rihanna", "Umbrella (feat. JAY-Z)"))).status, "ok");
  assert.equal(h.requests[0].url.searchParams.get("recording_name"), "Umbrella");
  await h.plugin.deactivate();
});

const UP = "Under Pressure";
const pressure = (u) => {
  if (u.pathname.startsWith("/acr")) return [{ recording_mbid: "obscure" }];
  if (u.pathname.startsWith("/recording-search")) {
    return [
      { recording_mbid: "obscure", recording_name: UP, artist_credit_name: "Queen" },
      { recording_mbid: "cover", recording_name: UP, artist_credit_name: "Somebody" },
      { recording_mbid: "known", recording_name: UP, artist_credit_name: "Queen & David Bowie" },
    ];
  }
  if (u.searchParams.get("recording_mbids") !== "known") return [];
  return [{ recording_name: UP, artist_credit_name: "Queen & David Bowie", score: 9 }, { recording_name: "Africa", artist_credit_name: "Toto", score: 5 }];
};

test("a recording nobody plays gives way to the song's known one, which is remembered", async () => {
  const h = makeHost({ route: pressure });
  const plugin = loadPlugin();
  plugin.activate(h.api);
  const out = await h.info.similar_tracks(track("Queen", UP));
  // Never the song itself, however the artist is credited.
  assert.deepEqual(out.value.items.map((i) => i.name), ["Africa"]);
  assert.ok(!h.requests.some((r) => r.url.searchParams.get("recording_mbids") === "cover"));
  const next = await h.autoContinue(ask({ current: { title: UP, artistName: "Queen" } }));
  assert.deepEqual(next.map((s) => s.title), ["Africa"]);
  await plugin.deactivate();
  assert.equal(h.store.lookups[0][1].id, "known");
});
