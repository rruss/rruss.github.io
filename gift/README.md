# Gift QR → Kaspi certificate

Each printed QR code opens a gift page. When the recipient taps the gift box, your phone gets a push notification with their name. You send the prepared Kaspi certificate, tap **Sent ✅**, and the status on their screen changes to "Готово!".

```
QR card ──► gift page (GitHub Pages) ──► Worker (Cloudflare) ──► ntfy.sh ──► your phone
                       ▲                    ▲       │                           │
                       └───── "Готово!" ────┼───────┘                           │
                                            └───────────── "Sent ✅" ◄───────────┘
```

The Worker keeps the list of gifts and their status. It is also needed because ntfy.sh rejects messages published by other websites.

## Setup

1. **Install ntfy** on your phone. A free ntfy.sh account and access token are recommended: without a token, the Worker may share ntfy's limits with other Cloudflare users.
2. **Deploy the Worker** (free Cloudflare account):
   ```
   cd worker
   npx wrangler login --scopes account:read user:read workers_scripts:write
   npx wrangler deploy
   ```
   Put the address it prints in `gift/config.js`.
3. **Publish the pages**: push to `main`. They appear at `https://rruss.github.io/gift/`.
4. **Open `https://rruss.github.io/gift/setup.html`**, copy the topic, subscribe to it in the ntfy app, and save it in the Worker:
   ```
   npx wrangler secret put TOPIC
   npx wrangler secret put NTFY_TOKEN   # optional, recommended
   ```
5. **Send a test notification** and tap **Sent ✅** on your phone. The setup page confirms that it worked.
6. **Open this page on my phone** shows a QR code that gives your phone the same list of gifts.

## For each gift

1. Add it in `setup.html` with a name and your wish. The wish is on the page from the first moment, because the recipient may leave for Kaspi before "Готово!" appears. Without a wish, the page shows the standard one from `index.html`. Both can be changed later without reprinting.
2. Rehearse: **Open page**, tap the box, tap **Sent ✅**. Try it on mobile data too.
3. Press **Reset**, so the gift says **Not opened** again.
4. Print the card at 100% scale. Scan it once to check it, without tapping the box.

## Changing the design

| File | What it is | Redesign |
|---|---|---|
| `index.html`, `img/` | The recipient's page: looks, texts, pictures | Change freely |
| `setup.html` | Your page: looks and texts | Change freely, keep the element ids |
| `gift.js` | The gift process in the browser | Leave alone |
| `setup.js` | Gift list, QR codes, printing | Leave alone |
| `config.js` | Address of the Worker | Leave alone |
| `../worker/` | Gifts, statuses, notifications (and the notification texts) | Leave alone |

`index.html` needs only two things from `gift.js`:

```js
const gift = startGift(({ state, name, note, live }) => { /* draw this state */ });
button.onclick = gift.open;
```

The states are `ready`, `waiting`, `slow`, `done`, `failed` and `badlink`; the top of `gift.js` explains them.

Open `index.html#demo` to try a design without real notifications, or `#demo=waiting`, `#demo=slow`, `#demo=done`, `#demo=failed`, `#demo=badlink` to see one state. This also works on the live site. A redesign needs only a push to `main`, not a Worker deploy, and printed QR codes keep working as long as the page stays at the same address.

## Privacy and safety

- **No money moves automatically.** You always press the Kaspi button yourself.
- Each QR code contains only that gift's random id. Whoever has it can see that gift's name and wish and open that gift, nothing else.
- Your topic controls everything, so keep it private. It is not in the repo or in the QR codes.
- Names and wishes are stored in your Cloudflare account. Names also pass through ntfy.sh in the notification. Don't put phone numbers or amounts in them.
- A gift marked as sent never notifies you again. An unsent gift can remind you every 5 minutes at most, when its page is reopened.

`qrcode.min.js` is [qrcodejs](https://github.com/davidshimjs/qrcodejs) 1.0.0 by davidshimjs, MIT license.

## If something fails

- **The Sent ✅ button doesn't appear**: tap the notification to open `setup.html`, then press **Mark as sent ✅**.
- **"topic does not match"**: the topic in `setup.html` differs from the Worker's `TOPIC` secret.
- **No notification arrives**: Android: Settings → Apps → ntfy → Battery → Unrestricted. The gift list shows if ntfy refused the message.
- **The recipient's page stays on "упаковывается"**: after 3 minutes it switches to a calm "загляни чуть позже" message. The gift still arrives in Kaspi either way.
- **You lost the topic**: it is shown in the ntfy app. Type it into `setup.html`.
