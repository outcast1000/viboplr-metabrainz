// A fake plugin API plus a scripted ListenBrainz. Requests are recorded so
// tests can assert on what was asked. Like the app, it refuses what the manifest
// has no permission for.
const { permissions } = require("../../manifest.json");

function need(permission) {
  if (!permissions.includes(permission)) throw new Error("PermissionError: " + permission);
}

function response(status, body, headers) {
  return {
    status,
    headers: headers || {},
    async json() { return body; },
    async text() { return JSON.stringify(body); },
  };
}

// opts.route(url: URL) → body | { status, body?, headers? } | undefined (404)
function makeHost(opts = {}) {
  const requests = [];
  const logs = [];
  const info = {};
  const store = opts.store || {};
  const host = { requests, logs, info, store, autoContinue: null };
  host.api = {
    log: (level, message) => logs.push({ level, message }),
    network: {
      async fetch(url, init) {
        const u = new URL(url);
        need("network:" + u.hostname);
        requests.push({ url: u, init });
        await null;
        const out = opts.route ? opts.route(u) : undefined;
        if (out === undefined) return response(404, {});
        if (out && typeof out.status === "number") return response(out.status, out.body, out.headers);
        return response(200, out);
      },
    },
    storage: {
      async get(key) { return store[key]; },
      async set(key, value) { store[key] = structuredClone(value); },
    },
    informationTypes: { onFetch(id, handler) { info[id] = handler; } },
    playback: { onAutoContinue(handler) { need("playback:control"); host.autoContinue = handler; } },
    library: { async findTrack({ title }) { need("library:read"); return (opts.owned || []).includes(title) ? [{ title }] : []; } },
    plugins: { async list() { need("plugins:call"); return opts.plugins || [{ enabled: true, status: "active", capabilities: { streamResolvers: 1 } }]; } },
  };
  return host;
}

module.exports = { makeHost };
