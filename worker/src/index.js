// Backend of the gift page. Keeps the list of gifts and sends push notifications through ntfy.
//
//   POST /gift          {g}                  recipient's page: name and status
//   POST /open          {g}                  recipient tapped the box: notify the owner
//   POST /sent/<g>/<key>                     the "Sent ✅" button in the notification
//   POST /admin         {topic, action, …}   setup.html; the topic is the owner's password
import { DurableObject } from "cloudflare:workers";

const RENOTIFY_MS = 5 * 60 * 1000;   // an unsent gift can ping the owner again only after this long
const MAX_GIFTS = 100;
const MAX_NAME = 40;
const MAX_NOTE = 200;

const ID = /^[a-z0-9]{16}$/;
const TOPIC = /^[-_A-Za-z0-9]{16,64}$/;
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";   // 32 characters, so % has no bias

const random = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => ALPHABET[x % 32]).join("");
const clean = (s, max) => Array.from(String(s ?? "").replace(/\s+/g, " ").trim()).slice(0, max).join("");
const fail = (status, error) => ({ status, body: { ok: false, error } });
const good = body => ({ status: 200, body: { ok: true, ...body } });

export default {
  async fetch(request, env) {
    const site = new URL(env.PAGE_URL).origin;
    const url = new URL(request.url);
    const reply = ({ status, body }) => Response.json(body, {
      status, headers: { "Access-Control-Allow-Origin": site, "Cache-Control": "no-store" },
    });

    if (request.method !== "POST") return reply(fail(405, "POST only"));
    if (!TOPIC.test(env.TOPIC || "")) return reply(fail(500, "the Worker's TOPIC secret is missing or invalid (16-64 letters, digits, - or _)"));
    const book = env.BOOK.get(env.BOOK.idFromName("main"));

    // Called by the ntfy app, not by a web page. The key is known only to the notification.
    const sent = url.pathname.match(/^\/sent\/([a-z0-9]+)\/([a-z0-9]+)$/);
    if (sent) return reply(await book.sentByKey(sent[1], sent[2]));

    if (request.headers.get("Origin") !== site) return reply(fail(403, "origin not allowed"));
    let data;
    try { data = JSON.parse(await request.text()); } catch { /* handled below */ }
    if (!data || typeof data !== "object") return reply(fail(400, "bad request"));

    if (url.pathname === "/admin") {
      if (data.topic !== env.TOPIC) return reply(fail(403, "topic does not match the Worker's TOPIC secret"));
      return reply(await book.admin(data, url.origin));
    }
    if (typeof data.g !== "string" || !ID.test(data.g)) return reply(fail(404, "no such gift"));
    if (url.pathname === "/gift") return reply(await book.view(data.g));
    if (url.pathname === "/open") return reply(await book.open(data.g, url.origin));
    return reply(fail(404, "not found"));
  },
};

export class GiftBook extends DurableObject {
  sending = new Map();   // gift id -> push in progress, so two taps at once make one push

  read(g) { return this.ctx.storage.get("gift:" + g); }
  write(gift) { return this.ctx.storage.put("gift:" + gift.id, gift); }

  // What the recipient's page may know. Durations, not times: their clock may be wrong.
  publicView(gift) {
    return good({
      name: gift.name,
      state: gift.sentAt ? "sent" : gift.notifiedAt ? "opened" : "new",
      note: gift.note,
      openedAgo: gift.openedAt ? Math.round((Date.now() - gift.openedAt) / 1000) : 0,
    });
  }

  async view(g) {
    const gift = await this.read(g);
    return gift ? this.publicView(gift) : fail(404, "no such gift");
  }

  async open(g, self) {
    let gift = await this.read(g);
    if (!gift) return fail(404, "no such gift");
    const due = !gift.sentAt && (!gift.notifiedAt || Date.now() - gift.notifiedAt > RENOTIFY_MS);
    if (due) {
      if (!this.sending.has(g)) {
        this.sending.set(g, this.notify(gift, self).finally(() => this.sending.delete(g)));
      }
      const error = await this.sending.get(g);
      gift = await this.read(g);
      if (!gift) return fail(404, "no such gift");
      // A failed reminder doesn't matter to the recipient; a failed first push does.
      if (error && !gift.notifiedAt && !gift.sentAt) return fail(502, error);
    }
    return this.publicView(gift);
  }

  async notify(gift, self) {
    const again = !!gift.notifiedAt;
    const round = gift.round;
    if (!gift.openedAt) await this.write(gift = { ...gift, openedAt: Date.now() });
    const who = gift.name || "Gift " + gift.id.slice(0, 4);
    const error = await this.push({
      title: again ? `🔁 ${who} is still waiting` : `🎁 ${who} opened the gift — send it now!`,
      message: again
        ? "Not marked as sent yet. Already sent it in Kaspi? Don't send it twice, just tap «Sent ✅»."
        : "Kaspi → Сертификаты → tap «Подарить сертификат». Then tap «Sent ✅» here.",
    }, `${self}/sent/${gift.id}/${gift.key}`);
    if (error) return error;
    // The gift may have been edited, sent, reset or deleted while the push was on its way.
    const fresh = await this.read(gift.id);
    if (fresh && fresh.round === round) await this.write({ ...fresh, notifiedAt: Date.now() });
    return null;
  }

  async push(text, sentUrl) {
    const headers = { "Content-Type": "application/json" };
    if (this.env.NTFY_TOKEN) headers.Authorization = `Bearer ${this.env.NTFY_TOKEN}`;
    try {
      const r = await fetch((this.env.NTFY_SERVER || "https://ntfy.sh") + "/", {
        method: "POST", headers, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          topic: this.env.TOPIC, ...text, priority: 5,
          click: this.env.PAGE_URL + "setup.html",
          actions: [{ action: "http", label: "Sent ✅", url: sentUrl, method: "POST", clear: true }],
        }),
      });
      await r.body?.cancel();
      return r.ok ? null : `ntfy answered ${r.status}`;
    } catch {
      return "ntfy is unreachable";
    }
  }

  async sentByKey(g, key) {
    if (g === "test") {
      const test = await this.ctx.storage.get("test");
      if (!test || test.key !== key) return fail(404, "old test");
      await this.ctx.storage.put("test", { ...test, sentAt: Date.now() });
      return good();
    }
    const gift = await this.read(g);
    if (!gift || gift.key !== key) return fail(404, "no such gift");
    if (!gift.sentAt) await this.write({ ...gift, sentAt: Date.now() });
    return good();
  }

  async admin(data, self) {
    const { action, id } = data;
    if (action === "test") {
      const key = random(16);
      await this.ctx.storage.put("test", { key });
      const error = await this.push({
        title: "🎁 TEST — they opened the gift",
        message: "This is a test. Tap «Sent ✅» to check the button.",
      }, `${self}/sent/test/${key}`);
      return error ? fail(502, error) : this.list();
    }
    if (action === "list") return this.list();

    const name = clean(data.name, MAX_NAME), note = clean(data.note, MAX_NOTE);
    if (action === "create") {
      if ((await this.gifts()).length >= MAX_GIFTS) return fail(400, `no more than ${MAX_GIFTS} gifts`);
      const gift = { id: random(16), key: random(16), round: random(8), name, note, createdAt: Date.now() };
      await this.write(gift);
      return this.list(gift.id);
    }

    const gift = typeof id === "string" && ID.test(id) ? await this.read(id) : null;
    if (!gift) return fail(404, "no such gift");
    switch (action) {
      case "edit": await this.write({ ...gift, name, note }); break;
      case "sent": if (!gift.sentAt) await this.write({ ...gift, sentAt: Date.now() }); break;
      // New key: "Sent ✅" on a notification from the rehearsal must not mark the real gift.
      case "reset": await this.write({ id, name: gift.name, note: gift.note, createdAt: gift.createdAt, key: random(16), round: random(8) }); break;
      case "delete": await this.ctx.storage.delete("gift:" + id); break;
      default: return fail(400, "unknown action");
    }
    return this.list(id);
  }

  async gifts() {
    const all = [...(await this.ctx.storage.list({ prefix: "gift:" })).values()];
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  async list(id) {
    const test = await this.ctx.storage.get("test");
    const gifts = (await this.gifts()).map(({ key, round, ...gift }) => gift);
    return good({ id, gifts, pageUrl: this.env.PAGE_URL, testOk: !!test?.sentAt });
  }
}
