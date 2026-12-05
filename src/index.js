// HMS Sip & Grill on Cloudflare: one Worker + one Durable Object (SQLite) that stores orders & bookings.
import customerHtml from "../public/index.html";
import staffHtml from "../staff/index.html";

const SEC = {
  "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};
const json = (o, s = 200, x = {}) => new Response(JSON.stringify(o), { status: s, headers: { ...SEC, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...x } });
const page = (b, s = 200, x = {}) => new Response(b, { status: s, headers: { ...SEC, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...x } });
const plain = (b, s = 200) => new Response(b, { status: s, headers: { ...SEC, "Content-Type": "text/plain; charset=utf-8" } });
const staffOK = (env, ip) => { const a = (env.STAFF_ALLOWED_IPS || "").split(",").map(x => x.trim()).filter(Boolean); return !a.length || a.some(p => ip.startsWith(p)); };

export default {
  async fetch(req, env) {
    const u = new URL(req.url), p = u.pathname, ip = req.headers.get("cf-connecting-ip") || "";
    if (p.startsWith("/api/")) {
      const h = new Headers(req.headers); h.set("x-ip", ip); // always overwritten: clients cannot spoof it
      return env.HUB.get(env.HUB.idFromName("main")).fetch(new Request(req, { headers: h }));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return plain("Method not allowed", 405);
    if (p === "/" || p === "/index.html") return page(customerHtml);
    if (env.STAFF_PATH && p === "/" + env.STAFF_PATH) return staffOK(env, ip) ? page(staffHtml, 200, { "X-Robots-Tag": "noindex" }) : plain("Not found", 404);
    if (p === "/robots.txt") return plain("User-agent: *\nAllow: /\n");
    return plain("Not found", 404);
  },
};

const enc = new TextEncoder();
const b64 = (s) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));
const sha = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ (b[i] || 0); return d === 0; };
const hmac = async (secret, msg) => { const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg))); };
const str = (v, n) => typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n) : "";
const rid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);

export class Hub {
  constructor(ctx, env) {
    this.sql = ctx.storage.sql; this.env = env;
    const x = (q) => this.sql.exec(q);
    x("CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,t TEXT,who TEXT,items TEXT,tot INTEGER,s TEXT,at INTEGER)");
    x("CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,k TEXT,n TEXT,w TEXT,key TEXT,s TEXT,at INTEGER)");
    x("CREATE TABLE IF NOT EXISTS hits(k TEXT,at INTEGER)");
    x("CREATE TABLE IF NOT EXISTS fails(k TEXT PRIMARY KEY,n INTEGER,t INTEGER)");
  }
  q(sql, ...p) { return [...this.sql.exec(sql, ...p)]; }
  limit(k, max, ms) {
    const n = Date.now();
    this.q("DELETE FROM hits WHERE at<?", n - 3600e3);
    this.q("INSERT INTO hits VALUES(?,?)", k, n);
    return this.q("SELECT COUNT(*) c FROM hits WHERE k=? AND at>?", k, n - ms)[0].c <= max;
  }
  async session(req) {
    const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)hms=([^;]+)/); if (!m || !this.env.SESSION_SECRET) return null;
    const [body, sig] = m[1].split("."); if (!body || !sig) return null;
    const good = await hmac(this.env.SESSION_SECRET, body); let got; try { got = Uint8Array.from(unb64(sig), (c) => c.charCodeAt(0)); } catch { return null; }
    if (!same(good, got)) return null;
    try { const s = JSON.parse(unb64(body)); return s.e > Date.now() ? s : null; } catch { return null; }
  }
  async fetch(req) {
    try { return await this.route(req); } catch (e) { return json({ error: "bad request" }, 400); }
  }
  async route(req) {
    const p = new URL(req.url).pathname, m = req.method, ip = req.headers.get("x-ip") || "";
    const body = async () => { const t = await req.text(); if (t.length > 20000) throw 0; return JSON.parse(t || "{}"); };
    if (p === "/api/order" && m === "POST") {
      if (!this.limit("o" + ip, 8, 60e3)) return json({ error: "slow down" }, 429);
      const b = await body(), items = Array.isArray(b.items) ? b.items.slice(0, 30).map((x) => str(x, 60)).filter(Boolean) : [], t = str(b.t, 20);
      if (!items.length || !t || !["bar", "kitchen"].includes(b.who)) return json({ error: "invalid" }, 400);
      this.q("INSERT INTO orders VALUES(?,?,?,?,?,?,?)", rid(), t, b.who, JSON.stringify(items), Math.max(0, Math.min(+b.tot || 0, 5e6)), "New", Date.now());
      return json({ ok: 1 });
    }
    if (p === "/api/booking" && m === "POST") {
      if (!this.limit("b" + ip, 5, 60e3)) return json({ error: "slow down" }, 429);
      const b = await body(); if (!["Event", "Pitch"].includes(b.k)) return json({ error: "invalid" }, 400);
      this.q("INSERT INTO bookings VALUES(?,?,?,?,?,?,?)", rid(), b.k, str(b.n, 60) || "Guest", str(b.w, 120), str(b.key, 80), "Awaiting payment", Date.now());
      return json({ ok: 1 });
    }
    if (p === "/api/booked" && m === "GET") return json(this.q("SELECT k,key FROM bookings WHERE s='Paid'"));
    if (!p.startsWith("/api/staff")) return json({ error: "not found" }, 404);
    // ---- staff
    if (!staffOK(this.env, ip)) return json({ error: "not found" }, 404);
    const accts = { barman: { role: "bar", pass: this.env.BARMAN_PASS }, chef: { role: "kitchen", pass: this.env.CHEF_PASS }, manager: { role: "all", pass: this.env.MANAGER_PASS } };
    if (p === "/api/staff/login" && m === "POST") {
      const b = await body(), u = str(b.user, 20).toLowerCase(), k = ip + u, acc = accts[u], n = Date.now();
      if (!this.env.SESSION_SECRET) return json({ error: "Staff logins are not set up yet (missing SESSION_SECRET)." }, 503);
      const f = this.q("SELECT n,t FROM fails WHERE k=?", k)[0] || { n: 0, t: 0 };
      if (f.n >= 5 && n - f.t < 15 * 60e3) return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
      let ok = false;
      if (acc && acc.pass && typeof b.pass === "string") ok = same(await sha(b.pass), await sha(acc.pass));
      if (!ok) { this.q("INSERT OR REPLACE INTO fails VALUES(?,?,?)", k, f.n + 1, n); return json({ error: acc && !acc.pass ? "This account has no password set yet." : "Wrong username or password" }, 401); }
      this.q("DELETE FROM fails WHERE k=?", k);
      const body64 = b64(JSON.stringify({ u, r: acc.role, e: n + 12 * 3600e3 })), sig = b64(String.fromCharCode(...(await hmac(this.env.SESSION_SECRET, body64))));
      return json({ role: acc.role, user: u }, 200, { "Set-Cookie": `hms=${body64}.${sig}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200` });
    }
    const me = await this.session(req); if (!me) return json({ error: "login" }, 401);
    if (p === "/api/staff/logout") return json({ ok: 1 }, 200, { "Set-Cookie": "hms=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict" });
    if (p === "/api/staff/me") return json({ role: me.r, user: me.u });
    const ord = (r) => ({ ...r, items: JSON.parse(r.items) });
    if (p === "/api/staff/orders" && m === "GET") {
      const rows = me.r === "all" ? this.q("SELECT * FROM orders ORDER BY at DESC LIMIT 150") : this.q("SELECT * FROM orders WHERE who=? ORDER BY at DESC LIMIT 150", me.r);
      return json(rows.map(ord));
    }
    let g = p.match(/^\/api\/staff\/orders\/(\w+)$/);
    if (g && m === "POST") {
      const o = this.q("SELECT * FROM orders WHERE id=?", g[1])[0];
      if (!o || !(me.r === "all" || o.who === me.r)) return json({ error: "no" }, 403);
      const nx = { New: "Preparing", Preparing: "Delivered" }[o.s]; if (!nx) return json({ error: "done" }, 400);
      this.q("UPDATE orders SET s=? WHERE id=?", nx, o.id); return json(ord({ ...o, s: nx }));
    }
    if (p === "/api/staff/bookings" && m === "GET") return me.r === "all" ? json(this.q("SELECT * FROM bookings ORDER BY at DESC LIMIT 150")) : json({ error: "no" }, 403);
    g = p.match(/^\/api\/staff\/bookings\/(\w+)\/paid$/);
    if (g && m === "POST") {
      if (me.r !== "all") return json({ error: "no" }, 403);
      const b = this.q("SELECT * FROM bookings WHERE id=?", g[1])[0]; if (!b) return json({ error: "no" }, 404);
      if (b.key && this.q("SELECT 1 x FROM bookings WHERE s='Paid' AND k=? AND key=?", b.k, b.key).length) return json({ error: "That slot is already confirmed" }, 409);
      this.q("UPDATE bookings SET s='Paid' WHERE id=?", b.id); return json({ ...b, s: "Paid" });
    }
    return json({ error: "not found" }, 404);
  }
}
