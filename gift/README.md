# Gift QR → Kaspi certificate

A printed QR code opens a New Year page with your wish. When the recipient taps the tree, a Telegram bot tells you who opened their gift. You send the prepared Kaspi certificate, tap **Sent ✅**, and the status on their page changes to "Готово!".

```
QR card ──► gift page (GitHub Pages) ──► Worker (Cloudflare) ──► Telegram bot ──► you
                       ▲                    ▲       │                              │
                       └───── "Готово!" ────┼───────┘                              │
                                            └────────────── "Sent ✅" ◄────────────┘
```

The bot needs no hosting of its own: its code is in the Worker.

## Setup

1. **Deploy the Worker** (free Cloudflare account):
   ```
   cd worker
   npx wrangler login --scopes account:read user:read workers_scripts:write
   npx wrangler deploy
   ```
   Put the address it prints in `gift/config.js`.
2. **Publish the pages**: push to `main`. They appear at `https://rruss.github.io/gift/`.
3. **Create a bot**: in Telegram, send `/newbot` to @BotFather. Keep the token private.
4. **Connect it**: in the `worker` folder, run `node setup.mjs` and paste the token. Open the link it prints and press **Start**. The bot then answers only you.

## For each gift

1. **➕ New gift**: send the name and your wish. You get the QR code as a picture and as a file.
2. **🖼 Card**: add a photo or your own design if you like, preview the card, choose where the QR code goes. The finished card comes to the chat; to print from a computer, use **Open in browser**.
3. **Rehearse**: **Open the page**, tap the tree, tap **Sent ✅** in the chat. Try it on mobile data too.
4. **♻️ Reset**, so the gift is ⚪️ not opened again. Otherwise the recipient will see your rehearsal.
5. **Print at 100% scale** (85 × 55 mm) and scan the printed card once, without tapping the tree.

The name, wish and card can be changed at any time: the QR code stays the same.

On the day: sound on for the bot's chat, and the certificate in Kaspi filled in up to «Подарить сертификат».

## Changing the design

| File | What it is | Redesign |
|---|---|---|
| `index.html`, `img/` | The recipient's page: looks, texts, pictures | Change freely |
| `card.html` | Card page: looks and texts | Change freely, keep the element ids |
| `card.js` | How the printed card is drawn | `draw()` and `layout()` |
| `gift.js` | The gift process in the browser | Leave alone |
| `config.js` | Address of the Worker | Leave alone |
| `../worker/` | Gifts, notifications, the bot | Leave alone |

`index.html` needs only two things from `gift.js`:

```js
const gift = startGift(({ state, name, note, live }) => { /* draw this state */ });
button.onclick = gift.open;
```

The states are `ready`, `waiting`, `slow`, `done`, `failed` and `badlink`; the top of `gift.js` explains them.

Open `index.html#demo` to try a design without real notifications, or `#demo=waiting`, `#demo=slow`, `#demo=done`, `#demo=failed`, `#demo=badlink` to see one state. This also works on the live site. A redesign needs only a push to `main`, not a Worker deploy, and printed QR codes keep working as long as the page stays at the same address.

## Privacy and safety

- **No money moves automatically.** You always press the Kaspi button yourself.
- A QR code contains only that gift's random id. Whoever has it can see that gift's name and wish and open that gift, nothing else. Editing its card needs a separate key that only your chat has.
- Whoever has the bot's token controls the bot. It is stored only as a secret in your Cloudflare account. If it leaks, make a new one in @BotFather and run `node setup.mjs` again.
- Names, wishes and statuses are stored in your Cloudflare account. They also pass through Telegram, and photos for cards are stored there. Don't put phone numbers or amounts in names and wishes.
- A gift marked as sent never notifies you again. An unsent gift can remind you every 5 minutes at most, when its page is reopened.

## If something fails

- **The bot doesn't answer**: run `node setup.mjs` again and open the link it prints.
- **You missed the message or can't find the button**: **🎁 My gifts** → the gift → **Mark as sent ✅**.
- **A gift shows ⚠️**: the recipient opened it, but Telegram didn't deliver the message to you. Send the certificate and mark it as sent.
- **The recipient's page stays on "упаковывается"**: after 3 minutes it switches to a calm "загляни чуть позже" message. The gift still arrives in Kaspi either way.

`worker/src/vendor/qrcode-generator.cjs` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 by Kazuhiko Arase, MIT license.
