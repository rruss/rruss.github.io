// Entry point of the backend. Everything is POST.
//
//   /gift         {g}                recipient's page: name, wish and status
//   /open         {g}                recipient opened the gift: notify the owner
//   /card         {g, k}             card page: design of the printed card and its QR code
//   /card/photo   {g, k}             card page: the owner's photo
//   /card/save    form               card page: save the design, send the finished card to the chat
//   /telegram     update             messages and button taps from Telegram
//
// g is the gift's id (it is in the QR code), k is the key of its card (only the owner's chat has it).
//
//   book.js      gifts and their statuses        bot.js   conversation with the owner
//   telegram.js  Telegram Bot API                qr.js    QR codes
import { derived, telegramFile } from "./telegram.js";
export { GiftBook } from "./book.js";

const ID = /^[a-z0-9]{16}$/;
const MAX_CARD_BYTES = 10 * 1024 * 1024;
const fail = (status, error) => ({ status, body: { ok: false, error } });

export default {
  async fetch(request, env) {
    const site = new URL(env.PAGE_URL).origin;
    const path = new URL(request.url).pathname;
    const cors = { "Access-Control-Allow-Origin": site, "Cache-Control": "no-store" };
    const reply = ({ status, body }) => Response.json(body, { status, headers: cors });

    if (request.method !== "POST") return reply(fail(405, "POST only"));
    if (!env.BOT_TOKEN) return reply(fail(500, "BOT_TOKEN is not set, run setup.mjs"));
    const book = env.BOOK.get(env.BOOK.idFromName("main"));

    if (path === "/telegram") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== await derived(env, "webhook")) return reply(fail(403, "not Telegram"));
      await book.telegramUpdate(await request.json());
      return reply({ status: 200, body: { ok: true } });       // anything else makes Telegram repeat the update
    }

    if (request.headers.get("Origin") !== site) return reply(fail(403, "origin not allowed"));

    if (path === "/card/save") {
      if (Number(request.headers.get("Content-Length") || 0) > MAX_CARD_BYTES) return reply(fail(413, "the card is too big"));
      let form;
      try { form = await request.formData(); } catch { return reply(fail(400, "bad request")); }
      const g = form.get("g"), k = form.get("k"), image = form.get("image");
      if (!ID.test(g) || !ID.test(k)) return reply(fail(404, "no such card"));
      if (!(image instanceof Blob) || image.type !== "image/jpeg" || image.size > MAX_CARD_BYTES) return reply(fail(400, "bad image"));
      const design = { pos: form.get("pos"), shift: form.get("shift"), big: form.get("big"), small: form.get("small") };
      return reply(await book.saveCard(g, k, design, await image.arrayBuffer()));
    }

    let data;
    try { data = JSON.parse(await request.text()); } catch { /* handled below */ }
    if (!data || typeof data.g !== "string" || !ID.test(data.g)) return reply(fail(404, "no such gift"));
    if (path === "/gift") return reply(await book.view(data.g));
    if (path === "/open") return reply(await book.open(data.g));

    if (typeof data.k !== "string" || !ID.test(data.k)) return reply(fail(404, "no such card"));
    if (path === "/card") return reply(await book.card(data.g, data.k));
    if (path === "/card/photo") {
      const photo = await book.cardPhoto(data.g, data.k);
      const file = photo && await telegramFile(env, photo);
      if (!file) return reply(fail(404, "no photo"));
      return new Response(file.body, { headers: { ...cors, "Content-Type": "application/octet-stream" } });
    }
    return reply(fail(404, "not found"));
  },
};
