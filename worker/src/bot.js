// The conversation with the owner in Telegram. Everybody else is ignored.
//
// Buttons carry "<action>:<gift id>", see onButton(). When the bot waits for an answer
// (a name, a wish, a photo), what it waits for is stored under "ask".
import { telegram, derived } from "./telegram.js";
import { qrPng } from "./qr.js";
import { MAX_GIFTS, MAX_NAME, MAX_NOTE, clean, label } from "./book.js";

const NEW = "➕ New gift", LIST = "🎁 My gifts", SKIP = "Skip", CANCEL = "Cancel";
const MENU = { keyboard: [[NEW, LIST]], resize_keyboard: true, is_persistent: true };
const ANSWER = { keyboard: [[SKIP, CANCEL]], resize_keyboard: true };
const CANCEL_ONLY = { keyboard: [[CANCEL]], resize_keyboard: true };
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_FILE = 20 * 1024 * 1024;   // Telegram doesn't let bots download more

const HELP = `Here you prepare gifts and hear when they are opened.

${NEW}: name, wish, and you get the QR code
${LIST}: statuses, cards, changes

When someone opens a gift, you get a message here. Send the certificate in Kaspi, then tap «Sent ✅».

Turn on sound for this chat. Don't put phone numbers or amounts in names and wishes.`;

const button = (text, data) => ({ text, callback_data: data });

export class Bot {
  constructor(env, book) { this.env = env; this.book = book; }

  call(method, params) { return telegram(this.env, method, params); }
  async say(text, reply_markup = MENU) {
    return this.call("sendMessage", { chat_id: await this.book.get("owner"), text, reply_markup, link_preview_options: { is_disabled: true } });
  }
  async sendFile(method, field, blob, filename, caption) {
    const form = new FormData();
    form.set("chat_id", String(await this.book.get("owner")));
    form.set(field, blob, filename);
    form.set("caption", caption);
    return this.call(method, form);
  }

  // ---- messages started by a gift ----
  // Both return an error text or null.
  async giftOpened(gift, again) {
    if (!await this.book.get("owner")) return "the bot has no owner yet, run setup.mjs";
    const text = again
      ? `🔁 ${label(gift)} is still waiting\n\nNot marked as sent yet. Already sent it in Kaspi? Don't send it twice, just tap «Sent ✅».`
      : `🎁 ${label(gift)} opened the gift — send it now!\n\nKaspi → Сертификаты → tap «Подарить сертификат». Then tap «Sent ✅» here.`;
    const r = await this.say(text, { inline_keyboard: [[button("Sent ✅", `sent:${gift.id}:${gift.key}`)]] });
    return r.ok ? null : r.error;
  }
  async cardFinished(gift, jpeg) {
    const r = await this.sendFile("sendDocument", "document", new Blob([jpeg], { type: "image/jpeg" }), `card-${gift.id.slice(0, 4)}.jpg`,
      `🖼 Card for ${label(gift)}\nPrint at 100% scale: 85 × 55 mm.`);
    return r.ok ? null : r.error;
  }

  // ---- everything that comes from Telegram ----
  async update(update) {
    const tap = update.callback_query, message = update.message;
    const from = (tap || message)?.from?.id;
    if (!from) return;
    // Telegram repeats an update if it didn't get our answer.
    const seen = await this.book.get("seen") || [];
    if (seen.includes(update.update_id)) return;
    await this.book.put("seen", [...seen, update.update_id].slice(-30));

    const owner = await this.book.get("owner");
    if (!owner) {
      if (message?.chat.type === "private" && message.text === "/start " + await derived(this.env, "owner")) {
        await this.book.put("owner", from);
        await this.say("👋 This bot is yours now, and answers only you.\n\n" + HELP);
      }
      return;
    }
    if (from !== owner) return;
    if (tap) await this.onButton(tap);
    else if (message.chat.type === "private") await this.onMessage(message);
  }

  async onMessage(message) {
    const text = (message.text || "").trim();
    const ask = await this.book.get("ask");
    const stop = () => this.book.put("ask", null);

    if (text.startsWith("/start") || text === "/help") { await stop(); await this.say(HELP); return; }
    if (text === NEW || text === "/new") return this.askName();
    if (text === LIST || text === "/gifts") { await stop(); await this.showList(); return; }
    if (text === CANCEL || text === "/cancel") { await stop(); await this.say("Cancelled."); return; }

    if (message.photo || message.document) {
      if (ask?.what === "photo") return this.takePhoto(ask.id, message);
      await this.say(`To put a picture on a card, open ${LIST}, choose a gift and tap «🖼 Card photo» first.`);
      return;
    }
    if (!ask || !text) { await this.say(`Use the buttons below: ${NEW} or ${LIST}.`); return; }

    const value = text === SKIP ? "" : text;
    if (ask.what === "newName") {
      if (await this.tooLong(value, MAX_NAME)) return;
      await this.book.put("ask", { what: "newWish", name: value });
      await this.say(`Your wish for ${value || "them"}? It is on the page from the first moment, up to ${MAX_NOTE} characters.\n\n${SKIP} = the standard New Year wish.`, ANSWER);
    } else if (ask.what === "newWish") {
      if (await this.tooLong(value, MAX_NOTE)) return;
      await stop();
      const gift = await this.book.create(ask.name, value);
      await this.say(`Done, the gift for ${label(gift)} is ready.`);
      await this.showGift(gift);
      await this.sendQr(gift);
    } else if (ask.what === "name" || ask.what === "note") {
      if (await this.tooLong(value, ask.what === "name" ? MAX_NAME : MAX_NOTE)) return;
      await stop();
      const gift = await this.book.update(ask.id, { [ask.what]: clean(value, MAX_NOTE) });
      await this.say(gift ? "Saved. The QR code stays the same." : "This gift was deleted.");
      if (gift) await this.showGift(gift);
    } else {
      await this.say("I'm waiting for a picture. Send a photo or an image file.", CANCEL_ONLY);
    }
  }

  async tooLong(value, max) {
    const length = Array.from(clean(value, 10000)).length;
    if (length > max) await this.say(`That's ${length} characters, the limit is ${max}. Send a shorter one.`, ANSWER);
    return length > max;
  }
  async askName() {
    if ((await this.book.gifts()).length >= MAX_GIFTS) { await this.say(`No more than ${MAX_GIFTS} gifts. Delete an old one first.`); return; }
    await this.book.put("ask", { what: "newName" });
    await this.say(`Who is the gift for? The page says «Анна, с Новым годом!», so send only the name.\n\n${SKIP} = no name.`, ANSWER);
  }
  async takePhoto(id, message) {
    const doc = message.document;
    if (doc && !IMAGE_TYPES.includes(doc.mime_type)) { await this.say("I can use JPG, PNG or WebP pictures. Send another one.", CANCEL_ONLY); return; }
    if (doc && doc.file_size > MAX_FILE) { await this.say("This file is over 20 MB. Send a smaller one.", CANCEL_ONLY); return; }
    const gift = await this.book.read(id);
    await this.book.put("ask", null);
    if (!gift) { await this.say("This gift was deleted."); return; }
    const photo = doc ? doc.file_id : message.photo.at(-1).file_id;   // the last size is the biggest
    const next = await this.book.update(id, { card: { ...gift.card, photo } });
    await this.say("Got it. Now look at the card and choose where the QR code goes.");
    await this.showCard(next);
  }

  // ---- screens ----
  status(gift) {
    if (gift.sentAt) return "✅ sent";
    if (gift.notifiedAt) return "🟡 opened, not sent yet";
    if (gift.openedAt) return "⚠️ opened, but the message to you failed";
    return "⚪️ not opened";
  }
  async showList(edit) {
    const gifts = await this.book.gifts();
    if (!gifts.length) return this.show(edit, `No gifts yet. Tap ${NEW}.`, []);
    return this.show(edit, "Your gifts:\n⚪️ not opened   🟡 opened   ✅ sent",
      gifts.map(gift => [button(`${this.status(gift).split(" ")[0]} ${label(gift)}`, "gift:" + gift.id)]));
  }
  showGift(gift, edit) {
    const text = `🎁 ${label(gift)}\n${this.status(gift)}\n\nWish: ${gift.note || "standard"}`;
    return this.show(edit, text, [
      [{ text: "🌐 Open the page", url: this.book.link(gift) }, button("🔳 QR code", "qr:" + gift.id)],
      [button("🖼 Card", "card:" + gift.id)],
      [button("✏️ Name", "name:" + gift.id), button("✏️ Wish", "note:" + gift.id)],
      [gift.sentAt ? null : button("Mark as sent ✅", "mark:" + gift.id), gift.openedAt || gift.sentAt ? button("♻️ Reset", "reset?:" + gift.id) : null].filter(Boolean),
      [button("🗑 Delete", "delete?:" + gift.id), button("« All gifts", "list")],
    ]);
  }
  showCard(gift, edit) {
    const url = this.book.cardLink(gift), photo = gift.card.photo;
    return this.show(edit, `🖼 Card for ${label(gift)}\n${photo ? "With your picture" : "Plain, without a picture"}\n\nIn the preview you move the QR code, change the text, and send the finished card here. You can make as many different cards as you like: the QR code is always the same.`, [
      [{ text: "👁 Preview and edit", web_app: { url } }],
      [{ text: "🖨 Open in browser to print", url }],
      [button(photo ? "🖼 Another picture" : "🖼 Card photo", "photo:" + gift.id), photo ? button("Remove picture", "nophoto:" + gift.id) : null].filter(Boolean),
      [button("⭐ Use this design for new gifts", "default:" + gift.id)],
      [button("« Back", "gift:" + gift.id)],
    ]);
  }
  // Replaces the message with the buttons. If Telegram doesn't allow that (the message is too old
  // or deleted), sends a new one. If it refuses a button that opens a page, does without it.
  async show(edit, text, inline_keyboard) {
    const attempt = async rows => {
      const reply_markup = { inline_keyboard: rows };
      if (edit) {
        const r = await this.call("editMessageText", { chat_id: edit.chat.id, message_id: edit.message_id, text, reply_markup, link_preview_options: { is_disabled: true } });
        if (r.ok || r.error.includes("not modified")) return true;
      }
      return (await this.say(text, reply_markup)).ok;
    };
    if (await attempt(inline_keyboard)) return;
    const plain = inline_keyboard.map(row => row.filter(b => !b.web_app)).filter(row => row.length);
    if (plain.length < inline_keyboard.length) await attempt(plain);
  }
  async sendQr(gift) {
    const png = await qrPng(this.book.link(gift));
    const caption = `🔳 QR code for ${label(gift)}`;
    const photo = await this.sendFile("sendPhoto", "photo", png, "qr.png", caption);
    const file = await this.sendFile("sendDocument", "document", png, `qr-${gift.id.slice(0, 4)}.png`, caption + "\nThis file is sharp, use it for printing.");
    if (!photo.ok && !file.ok) await this.say(`The QR code didn't get through: ${file.error}. Open the gift and tap «🔳 QR code» to try again.`);
  }

  // ---- buttons ----
  async onButton(tap) {
    const [action, id, key] = (tap.data || "").split(":"), message = tap.message;
    const answer = (text, alert = false) => this.call("answerCallbackQuery", { callback_query_id: tap.id, text, show_alert: alert });
    if (action === "list") { await answer(); await this.showList(message); return; }

    let gift = id ? await this.book.read(id) : null;
    if (!gift) { await answer("This gift was deleted.", true); return; }
    const ask = async (what, question, keyboard) => {
      await answer();
      await this.book.put("ask", { what, id });
      await this.say(question, keyboard);
    };

    switch (action) {
      case "sent":                                   // under "… opened the gift"
        if (gift.key !== key) { await answer("This button is from before a reset, so it does nothing.", true); return; }
        await this.book.markSent(id);
        await answer("Their page now says «Готово!»");
        await this.show(message, `✅ ${label(gift)}: sent`, []);
        return;
      case "gift": await answer(); await this.showGift(gift, message); return;
      case "card":
        if (!gift.card || !gift.cardKey) { await answer("This gift is from an older version. Delete it and make a new one.", true); return; }
        await answer(); await this.showCard(gift, message); return;
      case "qr": await answer("Sending…"); await this.sendQr(gift); return;
      case "name": return ask("name", `New name instead of «${gift.name || "no name"}»?\n\n${SKIP} = no name.`, ANSWER);
      case "note": return ask("note", `New wish for ${label(gift)}? Up to ${MAX_NOTE} characters.\n\n${SKIP} = the standard New Year wish.`, ANSWER);
      case "photo": return ask("photo", "Send a photo, or your own design as a file (JPG, PNG, WebP). Wide pictures fit best: the card is 85 × 55 mm.", CANCEL_ONLY);
      case "nophoto":
        gift = await this.book.update(id, { card: { ...gift.card, photo: "" } });
        await answer("Picture removed"); await this.showCard(gift, message); return;
      case "default":
        await this.book.put("defaultCard", gift.card);
        await answer("New gifts will start with this design."); return;
      case "mark":
        gift = await this.book.markSent(id);
        await answer("Marked as sent"); await this.showGift(gift, message); return;
      case "reset?":
        await answer();
        await this.show(message, `Reset «${label(gift)}» to not opened? Do this only after a rehearsal.`, [[button("♻️ Yes, reset", "reset:" + id), button("No", "gift:" + id)]]);
        return;
      case "reset":
        gift = await this.book.reset(id);
        await answer("Reset"); await this.showGift(gift, message); return;
      case "delete?":
        await answer();
        await this.show(message, `Delete «${label(gift)}»? Its printed QR code will stop working for good.`, [[button("🗑 Yes, delete", "delete:" + id), button("No", "gift:" + id)]]);
        return;
      case "delete":
        await this.book.remove(id);
        await answer("Deleted"); await this.showList(message); return;
      default: await answer();
    }
  }
}
