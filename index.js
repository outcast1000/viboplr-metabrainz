// MetaBrainz for Vibo: similar songs, auto-continue and community tags from
// ListenBrainz (whose tags are MusicBrainz's). Worker runtime: no fetch, only
// api.network.fetch to the hosts in the manifest. See CLAUDE.md for the rules.

var VERSION = "0.1.0";
var USER_AGENT = "Viboplr-MetaBrainz/" + VERSION + " ( https://viboplr.com )";
var LABS = "https://labs.api.listenbrainz.org/";
var LB = "https://api.listenbrainz.org/1/";
// The dataset the labs server serves; the endpoint has no default.
var SIMILAR_ALGORITHM = "session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30";

// Behind some proxies the labs server has taken 11-16 seconds.
var TIMEOUT_MS = 25000;
var MAX_CONCURRENT = 2;
var DEFAULT_PAUSE_MS = 60 * 1000;
var MAX_PAUSE_MS = 10 * 60 * 1000;

var DAY_MS = 24 * 60 * 60 * 1000;
var LOOKUP_STORE_KEY = "lookups";
var LOOKUP_MAX = 1000;
var LOOKUP_HIT_TTL = 180 * DAY_MS;
var LOOKUP_MISS_TTL = 7 * DAY_MS;
var LOOKUP_SAVE_DELAY_MS = 3000;
var SIMILAR_MEMO_MAX = 50;
var SIMILAR_MEMO_TTL = 6 * 60 * 60 * 1000;

var MAX_SIMILAR_ITEMS = 50;
var MAX_TAGS = 15;
var MAX_SUGGESTIONS = 20;
var SEED_RETURN_CHANCE = 0.25;

var api = null;

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------
// The edition rule is a port of Vibo's own (src/utils/normalize.ts there): a tag
// is dropped only when every word names an edition, so "Live" stays.
var NOT_ALNUM = /[^\p{Alphabetic}\p{N}]/gu;
var BRACKET_GROUP = /\(([^)]*)\)|\[([^\]]*)\]/g;
var EDITION_FILLER = ["album", "track", "version", "digital", "digitally", "edition", "original"];

function fold(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ς/g, "σ");
}

function isEditionOnly(tag) {
  var words = tag.toLowerCase().replace(/re-master/g, "remaster").split(NOT_ALNUM).filter(Boolean);
  function isEditionWord(w) { return w.indexOf("remaster") === 0 || w === "explicit" || w === "bonus"; }
  var names = words.some(isEditionWord) || (words.indexOf("album") !== -1 && words.indexOf("version") !== -1);
  return names && words.every(function (w) {
    return isEditionWord(w) || /^[0-9]+$/.test(w) || EDITION_FILLER.indexOf(w) !== -1;
  });
}

function stripEdition(title) {
  var original = String(title || "").trim();
  var t = original.replace(BRACKET_GROUP, function (whole, round, square) {
    return isEditionOnly(round !== undefined ? round : square || "") ? "" : whole;
  });
  for (;;) {
    var m = /\s+[-–—]\s+([^-–—]+)$/.exec(t);
    if (!m || !isEditionOnly(m[1])) break;
    t = t.slice(0, m.index);
  }
  return t.replace(/\s{2,}/g, " ").trim() || original;
}

function titleKey(title) {
  return fold(stripEdition(title)).replace(/ & /g, " and ").replace(NOT_ALNUM, "");
}

function artistKey(name) {
  return fold(name).replace(/^the\s+/, "").replace(/ & /g, " and ").replace(NOT_ALNUM, "");
}

// The artists in a credit: "Goat, MC Yallah" → goat, mcyallah. "and" and "+"
// are left alone, they sit inside band names.
function creditKeys(credit) {
  return String(credit || "")
    .split(/\s*[,;\/&]\s*|\s+(?:feat\.?|ft\.?|featuring|with|vs\.?|x)\s+/i)
    .map(artistKey)
    .filter(Boolean);
}

// The same credit, or one side's whole credit among the other's artists
// ("Queen" / "Queen & David Bowie").
function sameArtist(a, b) {
  var ka = artistKey(a);
  var kb = artistKey(b);
  if (!ka || !kb) return false;
  return ka === kb || creditKeys(a).indexOf(kb) !== -1 || creditKeys(b).indexOf(ka) !== -1;
}

function songKey(artist, title) {
  return artistKey(artist) + "|" + titleKey(title);
}

// ---------------------------------------------------------------------------
// Network: at most MAX_CONCURRENT requests, and none while a host asked us to
// wait. A refused request throws; nobody retries in a loop.
// ---------------------------------------------------------------------------
var active = 0;
var waiting = [];
var pausedUntil = {};

function hostOf(url) {
  return /^https:\/\/([^\/]+)/.exec(url)[1];
}

function takeSlot() {
  if (active < MAX_CONCURRENT) {
    active++;
    return Promise.resolve();
  }
  return new Promise(function (resolve) { waiting.push(resolve); });
}

function freeSlot() {
  var next = waiting.shift();
  if (next) next();
  else active--;
}

function seconds(headers, name) {
  var n = parseFloat(headers && headers[name]);
  return isFinite(n) && n >= 0 ? n : null;
}

function pause(host, secs) {
  var ms = secs === null ? DEFAULT_PAUSE_MS : Math.min(MAX_PAUSE_MS, Math.max(1000, secs * 1000));
  pausedUntil[host] = Math.max(pausedUntil[host] || 0, Date.now() + ms);
}

async function getJson(url) {
  var host = hostOf(url);
  await takeSlot();
  try {
    if ((pausedUntil[host] || 0) > Date.now()) throw new Error("ListenBrainz is busy — try again in a minute");
    var resp = await api.network.fetch(url, {
      headers: { "User-Agent": USER_AGENT, "Accept": "application/json" },
      timeoutMs: TIMEOUT_MS,
    });
    if (resp.status === 429 || resp.status === 503) {
      var wait = seconds(resp.headers, "retry-after");
      pause(host, wait === null ? seconds(resp.headers, "x-ratelimit-reset-in") : wait);
      throw new Error("ListenBrainz is busy — try again in a minute");
    }
    if (resp.status === 401 || resp.status === 403) {
      pause(host, MAX_PAUSE_MS / 1000);
      throw new Error("ListenBrainz refused the request (HTTP " + resp.status + ")");
    }
    if (resp.status < 200 || resp.status >= 300) throw new Error("ListenBrainz answered HTTP " + resp.status);
    if (seconds(resp.headers, "x-ratelimit-remaining") === 0) {
      pause(host, seconds(resp.headers, "x-ratelimit-reset-in"));
    }
    return await resp.json();
  } finally {
    freeSlot();
  }
}

// ListenBrainz answers lists here; anything else is a changed API, which must
// read as a failure and not as "nothing found".
async function getList(url) {
  var data = await getJson(url);
  if (!Array.isArray(data)) throw new Error("ListenBrainz sent an answer this plugin doesn't understand");
  return data;
}

// Identical work in flight is shared: the tab and the tag editors can ask for
// one song at the same moment.
var inFlight = {};
function shared(key, run) {
  if (!inFlight[key]) {
    inFlight[key] = run().finally(function () { delete inFlight[key]; });
  }
  return inFlight[key];
}

// ---------------------------------------------------------------------------
// Artist + title → recording MBID, remembered (misses too, for a week)
// ---------------------------------------------------------------------------
var lookups = null; // songKey → { id: mbid | null, at: ms }
var lookupsLoading = null;
var saveTimer = null;

function loadLookups() {
  if (lookups) return Promise.resolve(lookups);
  if (!lookupsLoading) {
    lookupsLoading = Promise.resolve()
      .then(function () { return api.storage.get(LOOKUP_STORE_KEY); })
      .catch(function (e) {
        api.log("warn", "Couldn't read the saved lookups: " + message(e));
        return null;
      })
      .then(function (saved) {
        lookups = new Map(Array.isArray(saved) ? saved : []);
        return lookups;
      });
  }
  return lookupsLoading;
}

function saveLookups() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!lookups) return Promise.resolve();
  return Promise.resolve()
    .then(function () { return api.storage.set(LOOKUP_STORE_KEY, Array.from(lookups)); })
    .catch(function (e) { api.log("warn", "Couldn't save the lookups: " + message(e)); });
}

function rememberLookup(key, id) {
  lookups.delete(key); // re-inserted last: the Map's order is the eviction order
  lookups.set(key, { id: id, at: Date.now() });
  while (lookups.size > LOOKUP_MAX) lookups.delete(lookups.keys().next().value);
  if (!saveTimer) saveTimer = setTimeout(saveLookups, LOOKUP_SAVE_DELAY_MS);
}

function param(name, value) {
  return name + "=" + encodeURIComponent(value);
}

async function lookUpRecording(artist, title) {
  var clean = stripEdition(title);
  // An exact match on both names (case, accents and punctuation ignored).
  var exact = await getList(LABS + "acr-lookup/json?" + param("artist_credit_name", artist) + "&" + param("recording_name", clean));
  if (exact[0] && exact[0].recording_mbid) return exact[0].recording_mbid;
  // A fuzzy search, which ranks covers and other versions alongside the song:
  // only a result with both names right counts.
  var found = await getList(LABS + "recording-search/json?" + param("query", artist + " " + clean));
  var want = titleKey(title);
  for (var i = 0; i < found.length; i++) {
    var r = found[i];
    if (r && r.recording_mbid && titleKey(r.recording_name) === want && sameArtist(r.artist_credit_name, artist)) {
      return r.recording_mbid;
    }
  }
  return null;
}

async function findRecording(artist, title) {
  if (!artistKey(artist) || !titleKey(title)) return null;
  var key = songKey(artist, title);
  var known = (await loadLookups()).get(key);
  if (known && Date.now() - known.at < (known.id ? LOOKUP_HIT_TTL : LOOKUP_MISS_TTL)) return known.id;
  return shared("lookup:" + key, async function () {
    var id = await lookUpRecording(artist, title);
    rememberLookup(key, id);
    return id;
  });
}

// ---------------------------------------------------------------------------
// Similar songs
// ---------------------------------------------------------------------------
var similarMemo = new Map(); // mbid → { at, songs }

// [{ title, artist, album, score }], best first, each song once.
async function similarSongs(artist, title) {
  var id = await findRecording(artist, title);
  if (!id) return [];
  var memo = similarMemo.get(id);
  var songs = memo && Date.now() - memo.at < SIMILAR_MEMO_TTL ? memo.songs : null;
  if (!songs) {
    songs = await shared("similar:" + id, async function () {
      var rows = await getList(LABS + "similar-recordings/json?" + param("recording_mbids", id) + "&" + param("algorithm", SIMILAR_ALGORITHM));
      var list = rows
        .filter(function (r) { return r && r.recording_name && r.artist_credit_name && r.score > 0; })
        .sort(function (a, b) { return b.score - a.score; })
        .map(function (r) {
          return { title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || null, score: r.score };
        });
      similarMemo.delete(id);
      similarMemo.set(id, { at: Date.now(), songs: list });
      if (similarMemo.size > SIMILAR_MEMO_MAX) similarMemo.delete(similarMemo.keys().next().value);
      return list;
    });
  }
  var seen = {};
  seen[songKey(artist, title)] = true;
  return songs.filter(function (s) {
    var key = songKey(s.artist, s.title);
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

async function fetchSimilarTracks(entity) {
  if (entity.kind !== "track" || !entity.artistName) return { status: "not_found" };
  var songs = (await similarSongs(entity.artistName, entity.name)).slice(0, MAX_SIMILAR_ITEMS);
  if (songs.length === 0) return { status: "not_found" };
  var top = songs[0].score;
  return {
    status: "ok",
    value: {
      items: songs.map(function (s) {
        // The score has no unit; as a share of the best match it reads as one.
        return { name: s.title, subtitle: s.artist, value: Math.max(1, Math.round((s.score / top) * 100)), libraryKind: "track" };
      }),
      _meta: { providerName: "ListenBrainz", homepageUrl: "https://listenbrainz.org" },
    },
  };
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------
// Most-voted first, names once. One vote is often a stray remark ("bridge"), so
// it counts only for a genre MusicBrainz knows, or when nothing has two.
function rankTags(rows) {
  var byName = {};
  (Array.isArray(rows) ? rows : []).forEach(function (r) {
    if (!r || typeof r.tag !== "string" || !r.tag.trim() || !(r.count > 0)) return;
    var name = r.tag.trim();
    var t = byName[fold(name)] || (byName[fold(name)] = { name: name, count: 0, genre: false });
    t.count += r.count;
    if (r.genre_mbid) t.genre = true;
  });
  var tags = Object.keys(byName).map(function (k) { return byName[k]; });
  if (tags.some(function (t) { return t.count > 1; })) {
    tags = tags.filter(function (t) { return t.genre || t.count > 1; });
  }
  return tags.sort(function (a, b) { return b.count - a.count || (b.genre ? 1 : 0) - (a.genre ? 1 : 0); });
}

function toTagItems(tags) {
  var seen = {};
  return tags.filter(function (t) {
    var key = fold(t.name);
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  }).slice(0, MAX_TAGS).map(function (t) {
    return { name: t.name, url: "https://musicbrainz.org/tag/" + encodeURIComponent(t.name) };
  });
}

async function fetchTrackTags(entity) {
  if (entity.kind !== "track" || !entity.artistName) return { status: "not_found" };
  var id = await findRecording(entity.artistName, entity.name);
  if (!id) return { status: "not_found" };
  var data = await getJson(LB + "metadata/recording/?" + param("recording_mbids", id) + "&inc=tag");
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("ListenBrainz sent an answer this plugin doesn't understand");
  }
  var tag = (data[id] && data[id].tag) || {};
  var tags = toTagItems(rankTags(tag.recording).concat(rankTags(tag.release_group)));
  var artistTags = toTagItems(rankTags(tag.artist));
  if (tags.length === 0 && artistTags.length === 0) return { status: "not_found" };
  return {
    status: "ok",
    value: {
      tags: tags,
      artistTags: artistTags,
      suggestable: true,
      _meta: { providerName: "MusicBrainz", url: "https://musicbrainz.org/recording/" + id, homepageUrl: "https://musicbrainz.org" },
    },
  };
}

// ---------------------------------------------------------------------------
// Auto-continue
// ---------------------------------------------------------------------------
// Suggestions are songs by name: without a plugin that finds a source for them
// there is nothing to play.
async function hasPlaybackSource() {
  if (!api.plugins || typeof api.plugins.list !== "function") return true;
  try {
    return ((await api.plugins.list()) || []).some(function (p) {
      return p && p.enabled && p.status === "active" && p.capabilities && p.capabilities.streamResolvers > 0;
    });
  } catch (e) {
    api.log("warn", "Couldn't list the plugins: " + message(e));
    return true;
  }
}

// Shuffled with the better matches likelier to come first, so one song isn't
// always followed by the same one.
function weightedShuffle(songs) {
  return songs
    .map(function (s) { return { s: s, k: Math.pow(Math.random(), 1 / s.score) }; })
    .sort(function (a, b) { return b.k - a.k; })
    .map(function (x) { return x.s; });
}

async function suggestNext(request) {
  var current = request && request.current;
  if (!current || !current.title || !current.artistName || request.formatFilter === "video") return null;
  if (!(await hasPlaybackSource())) return null;
  var first = request.sessionSeed;
  var seeds = [{ title: current.title, artistName: current.artistName }];
  if (first && first.title && first.artistName && songKey(first.artistName, first.title) !== songKey(current.artistName, current.title)) {
    // Now and then go back to what the user started with, so a long chain of
    // similar-to-similar doesn't drift; and use it when the current song has none.
    if (Math.random() < SEED_RETURN_CHANCE) seeds.unshift(first);
    else seeds.push(first);
  }
  var skip = {};
  seeds.concat(request.recent || []).forEach(function (r) {
    if (r && r.title) skip[songKey(r.artistName, r.title)] = true;
  });
  for (var i = 0; i < seeds.length; i++) {
    var songs = (await similarSongs(seeds[i].artistName, seeds[i].title)).filter(function (s) {
      return !skip[songKey(s.artist, s.title)];
    });
    if (songs.length > 0) {
      var count = Math.max(1, Math.min(request.count || 8, MAX_SUGGESTIONS));
      return weightedShuffle(songs).slice(0, count).map(function (s) {
        return { title: s.title, artist_name: s.artist, album_title: s.album };
      });
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
function message(e) {
  return e && e.message ? e.message : String(e);
}

function answerOrError(what, handler) {
  return async function (entity) {
    try {
      return await handler(entity);
    } catch (e) {
      api.log("warn", what + " for “" + entity.name + "” failed: " + message(e));
      return { status: "error", message: message(e) };
    }
  };
}

function activate(hostApi) {
  api = hostApi;
  api.informationTypes.onFetch("similar_tracks", answerOrError("Similar songs", fetchSimilarTracks));
  api.informationTypes.onFetch("track_tags", answerOrError("Tags", fetchTrackTags));
  if (api.playback && typeof api.playback.onAutoContinue === "function") {
    api.playback.onAutoContinue(function (request) {
      return suggestNext(request).catch(function (e) {
        api.log("warn", "Auto-continue failed: " + message(e));
        return null;
      });
    });
  }
}

function deactivate() {
  return saveTimer ? saveLookups() : undefined;
}

return {
  activate: activate,
  deactivate: deactivate,
  _testHooks: { stripEdition: stripEdition, titleKey: titleKey, sameArtist: sameArtist, rankTags: rankTags, version: VERSION },
};
