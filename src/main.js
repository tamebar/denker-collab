import { DurableObject } from "cloudflare:workers";
import PAGE from "./page.html";
import START from "./start.html";

// Shared answer sheets for the Dr. Denker Kerstpuzzel 2026. No accounts: anyone with a session's link can edit it.
const ROWS = [[0,10],[0,10],[0,8],[2,8],[2,4],[0,10],[3,7],[2,8],[1,6],[3,10],[1,4],[4,8],[0,11],[0,8],[0,11],[1,6],[0,5],[1,10],[0,8],[1,7],[4,6],[3,5],[1,8],[2,5],[1,5],[0,8],[3,7],[3,5],[1,9],[1,10],[1,9],[4,9],[3,5],[2,9],[2,5],[3,6],[2,10],[2,9],[3,7],[0,6]]; // [first column, number of cells] for words 1-40
const KERST = { title: "Dr. Denker samen oplossen", rows: ROWS, key: 4, kerst: true };
const cellsOf = rows => new Set(rows.flatMap(([s, n], r) => Array.from({ length: n }, (_, i) => `${r},${s + i}`)));

// Only whole numbers and a short title get through, since the grid ends up in the page.
function cleanGrid(g) {
  const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
  if (!g || !Array.isArray(g.rows) || !int(g.rows.length, 1, 60) || typeof g.title !== "string") return null;
  if (!g.rows.every(w => Array.isArray(w) && w.length === 2 && int(w[0], 0, 29) && int(w[1], 1, 30) && w[0] + w[1] <= 30)) return null;
  if (!int(g.key, -1, 29)) return null;
  return { title: g.title.trim().slice(0, 60) || "Samen puzzelen", rows: g.rows.map(([s, n]) => [s, n]), key: g.key };
}
const VALUE = /^(?:[A-Z0-9]?|IJ)$/;
const MAX_SOCKETS = 150, STALE_MS = 120000;

export class Puzzle extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS cells (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS clues (id INTEGER PRIMARY KEY, b BLOB NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS grid (id INTEGER PRIMARY KEY, j TEXT NOT NULL)");
    this.load();
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  load() {
    const saved = this.ctx.storage.sql.exec("SELECT j FROM grid WHERE id = 1").toArray()[0];
    this.grid = saved ? JSON.parse(saved.j) : KERST;
    this.valid = cellsOf(this.grid.rows);
  }

  getGrid() { return this.grid; }

  setGrid(g) { // only while a session is being created
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO grid (id, j) VALUES (1, ?)", JSON.stringify(g));
    this.load();
  }

  cells() {
    return Object.fromEntries(this.ctx.storage.sql.exec("SELECT k, v FROM cells").toArray().map(r => [r.k, r.v]));
  }

  getClues() { return this.ctx.storage.sql.exec("SELECT b FROM clues WHERE id = 1").toArray()[0]?.b ?? null; }

  putClues(b) { // once only, so nobody can replace the pictures
    if (this.getClues()) return false;
    this.ctx.storage.sql.exec("INSERT INTO clues (id, b) VALUES (1, ?)", b);
    this.broadcast({ clues: true });
    return true;
  }

  here(gone) {
    const out = {}, now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      const seen = Math.max(a?.t ?? 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (ws !== gone && a && ws.readyState === 1 && now - seen < STALE_MS) out[a.id] = a.cur;
    }
    return out;
  }

  broadcast(msg, except) {
    const s = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) try { ws.send(s); } catch {}
  }

  async fetch(request) {
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("Vol", { status: 503 });
    const id = new URL(request.url).searchParams.get("id").slice(0, 6);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, cur: "", t: Date.now() });
    const here = this.here();
    server.send(JSON.stringify({ full: true, cells: this.cells(), here, me: id }));
    this.broadcast({ here }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) {
    let d;
    try { d = typeof raw === "string" && raw.length <= 16384 ? JSON.parse(raw) : null; } catch {}
    const ok = d && Number.isInteger(d.n) && (d.cur === "" || this.valid.has(d.cur)) && d.cells && typeof d.cells === "object"
      && Object.entries(d.cells).every(([k, v]) => this.valid.has(k) && typeof v === "string" && VALUE.test(v));
    if (!ok) return ws.close(1008, "bad message");
    const keys = Object.keys(d.cells);
    for (const k of keys) this.ctx.storage.sql.exec(
      "INSERT INTO cells (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE v <> excluded.v", k, d.cells[k]);
    ws.serializeAttachment({ ...ws.deserializeAttachment(), cur: d.cur, t: Date.now() });
    const here = this.here();
    ws.send(JSON.stringify({ ack: d.n, here }));
    this.broadcast(keys.length ? { cells: d.cells, here } : { here }, ws);
  }

  webSocketClose(ws) { this.broadcast({ here: this.here(ws) }, ws); }
  webSocketError(ws) { this.broadcast({ here: this.here(ws) }, ws); }
}

const hex = b => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");

// A session key is 20 random hex digits plus 8 check digits, so a mistyped link gives a 404 and not an empty session.
async function check(id, env) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(id)), 0, 4));
}

async function session(key, env) {
  if (key === env.KEY) return env.PUZZLE.getByName("2026"); // the first session, from before there were several
  if (!/^[a-f0-9]{28}$/.test(key ?? "") || await check(key.slice(0, 20), env) !== key.slice(20)) return null;
  return env.PUZZLE.getByName("s:" + key);
}

// Starts a session. One started from another session takes its grid and pictures along, not its answers.
async function create(request, env, u) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (request.headers.get("Origin") !== u.origin) return new Response("Forbidden", { status: 403 });
  let own = null;
  if (request.headers.get("Content-Type") === "application/json") {
    if (!(Number(request.headers.get("Content-Length")) <= 8192)) return new Response("Te groot", { status: 413 });
    try { own = cleanGrid(await request.json()); } catch {}
    if (!own) return new Response("Ongeldig diagram", { status: 400 });
  }
  const id = hex(crypto.getRandomValues(new Uint8Array(10))), key = id + await check(id, env);
  const from = u.searchParams.has("from") ? await session(u.searchParams.get("from"), env) : null;
  const grid = own ?? (from && await from.getGrid()), pictures = !own && from && await from.getClues();
  if (grid && !grid.kerst) await (await session(key, env)).setGrid(grid);
  if (pictures) await (await session(key, env)).putClues(pictures);
  return Response.json({ key }, { headers: { "Cache-Control": "no-store" } });
}

async function clues(request, puzzle, u) {
  if (request.method === "PUT") {
    if (request.headers.get("Origin") !== u.origin) return new Response("Forbidden", { status: 403 });
    if (!(Number(request.headers.get("Content-Length")) <= 1800000)) return new Response("Te groot", { status: 413 });
    const b = await request.arrayBuffer(), h = new Uint8Array(b, 0, Math.min(3, b.byteLength));
    if (b.byteLength > 1800000 || h[0] !== 255 || h[1] !== 216 || h[2] !== 255) return new Response("Geen JPEG", { status: 400 });
    return new Response(null, { status: await puzzle.putClues(b) ? 201 : 409 });
  }
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const b = await puzzle.getClues();
  return new Response(b, { status: b ? 200 : 404, headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex", "Cache-Control": b ? "private, max-age=86400" : "no-store" } });
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === "/new") return create(request, env, u);
    const [, key, file, ...rest] = u.pathname.split("/");
    const puzzle = key && !rest.length ? await session(key, env) : null;
    if (puzzle && file === "ws") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
      if (request.headers.get("Origin") !== u.origin) return new Response("Forbidden", { status: 403 });
      if (!/^[a-f0-9]{24}$/.test(u.searchParams.get("id") ?? "")) return new Response("Bad id", { status: 400 });
      return puzzle.fetch(request);
    }
    if (puzzle && file === "clues.jpg") return clues(request, puzzle, u);
    if (u.pathname !== "/" && !(puzzle && file === undefined)) return new Response("Niet gevonden", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const page = puzzle ? PAGE.replace("__GRID__", JSON.stringify(await puzzle.getGrid()).replace(/</g, "\\u003c").replace(/\$/g, "\\u0024")) : START;
    return new Response(page, { headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' ${u.origin.replace(/^http/, "ws")}; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    } });
  },
};
