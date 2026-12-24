// The list of gifts. One Durable Object keeps everything, so taps at the same moment can't clash.
//
// A gift: { id, key, cardKey, round, name, note, card, createdAt, openedAt, notifiedAt, sentAt }
//   key      is in the "Sent" button; a reset changes it, so buttons from a rehearsal stop working
//   cardKey  is in the link to the card page
//   card     design of the printed card, see DEFAULT_CARD
import { DurableObject } from "cloudflare:workers";
import { Bot } from "./bot.js";
import { qrRows } from "./qr.js";

const RENOTIFY_MS = 5 * 60 * 1000;   // an unsent gift can ping the owner again only after this long
export const MAX_GIFTS = 90;         // Telegram allows 100 buttons under a message
export const MAX_NAME = 40;
export const MAX_NOTE = 200;

export const POSITIONS = ["left", "right", "tl", "tr", "bl", "br"];
const DEFAULT_CARD = {
  photo: "",                         // Telegram file id, "" = plain card
  pos: "left",                       // where the QR code is
  shift: 50,                         // which part of a photo that doesn't fit is shown, 0-100
  big: "Отсканируй меня",
  small: "Камерой телефона — там тебя ждёт подарок",
};

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";   // 32 characters, so % has no bias
const random = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => ALPHABET[x % 32]).join("");
export const clean = (s, max) => Array.from(String(s ?? "").replace(/\s+/g, " ").trim()).slice(0, max).join("");
export const label = gift => gift.name || "Gift " + gift.id.slice(0, 4);

const fail = (status, error) => ({ status, body: { ok: false, error } });
const good = body => ({ status: 200, body: { ok: true, ...body } });

export class GiftBook extends DurableObject {
  sending = new Map();   // gift id -> notification in progress, so two taps at once make one
  bot = new Bot(this.env, this);

  // ---- storage ----
  get(name) { return this.ctx.storage.get(name); }
  put(name, value) { return this.ctx.storage.put(name, value); }
  read(id) { return this.get("gift:" + id); }
  write(gift) { return this.put("gift:" + gift.id, gift); }
  remove(id) { return this.ctx.storage.delete("gift:" + id); }

  async gifts() {
    const all = [...(await this.ctx.storage.list({ prefix: "gift:" })).values()];
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }
  async create(name, note) {
    const gift = {
      id: random(16), key: random(16), cardKey: random(16), round: random(8),
      name: clean(name, MAX_NAME), note: clean(note, MAX_NOTE),
      card: { ...DEFAULT_CARD, ...await this.get("defaultCard") }, createdAt: Date.now(),
    };
    await this.write(gift);
    return gift;
  }
  // Changes some fields of a gift. Returns the new gift, or null if it's gone.
  async update(id, fields) {
    const gift = await this.read(id);
    if (!gift) return null;
    const next = { ...gift, ...fields };
    await this.write(next);
    return next;
  }
  async markSent(id) {
    const gift = await this.read(id);
    return gift && !gift.sentAt ? this.update(id, { sentAt: Date.now() }) : gift;
  }
  reset(id) {
    return this.update(id, { key: random(16), round: random(8), openedAt: undefined, notifiedAt: undefined, sentAt: undefined });
  }

  // ---- recipient's page ----
  // Durations, not times: the recipient's clock may be wrong.
  publicView(gift) {
    return good({
      name: gift.name,
      note: gift.note,
      state: gift.sentAt ? "sent" : gift.notifiedAt ? "opened" : "new",
      openedAgo: gift.openedAt ? Math.round((Date.now() - gift.openedAt) / 1000) : 0,
    });
  }
  async view(id) {
    const gift = await this.read(id);
    return gift ? this.publicView(gift) : fail(404, "no such gift");
  }
  async open(id) {
    let gift = await this.read(id);
    if (!gift) return fail(404, "no such gift");
    const due = !gift.sentAt && (!gift.notifiedAt || Date.now() - gift.notifiedAt > RENOTIFY_MS);
    if (due) {
      if (!this.sending.has(id)) this.sending.set(id, this.notify(gift).finally(() => this.sending.delete(id)));
      const error = await this.sending.get(id);
      gift = await this.read(id);
      if (!gift) return fail(404, "no such gift");
      // A failed reminder doesn't matter to the recipient; a failed first notification does.
      if (error && !gift.notifiedAt && !gift.sentAt) return fail(502, error);
    }
    return this.publicView(gift);
  }
  async notify(gift) {
    if (!gift.openedAt) gift = await this.update(gift.id, { openedAt: Date.now() });
    if (!gift) return "the gift was deleted";
    const error = await this.bot.giftOpened(gift, !!gift.notifiedAt);
    if (error) return error;
    // The gift may have been reset or deleted while the message was on its way.
    const fresh = await this.read(gift.id);
    if (fresh && fresh.round === gift.round) await this.update(gift.id, { notifiedAt: Date.now() });
    return null;
  }

  // ---- card page ----
  link(gift) { return this.env.PAGE_URL + "#g=" + gift.id; }
  cardLink(gift) { return `${this.env.PAGE_URL}card.html#g=${gift.id}&k=${gift.cardKey}`; }

  async cardGift(id, cardKey) {
    const gift = await this.read(id);
    return gift && gift.cardKey === cardKey ? gift : null;
  }
  async card(id, cardKey) {
    const gift = await this.cardGift(id, cardKey);
    if (!gift) return fail(404, "no such card");
    const { photo, ...design } = gift.card;
    return good({ label: label(gift), hasPhoto: !!photo, design, qr: qrRows(this.link(gift)) });
  }
  async cardPhoto(id, cardKey) { return (await this.cardGift(id, cardKey))?.card.photo || null; }
  async saveCard(id, cardKey, { pos, shift, big, small }, jpeg) {
    const gift = await this.cardGift(id, cardKey);
    if (!gift) return fail(404, "no such card");
    const card = {
      photo: gift.card.photo,
      pos: POSITIONS.includes(pos) ? pos : gift.card.pos,
      shift: Math.min(100, Math.max(0, Math.round(Number(shift)) || 0)),
      big: clean(big, 60), small: clean(small, 120),
    };
    await this.update(id, { card });
    const error = await this.bot.cardFinished(gift, jpeg);
    return error ? fail(502, error) : good();
  }

  telegramUpdate(update) { return this.bot.update(update); }
}
