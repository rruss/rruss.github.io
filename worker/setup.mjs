// Connects the Telegram bot to the Worker. Run it once after `npx wrangler deploy`:
//
//   node setup.mjs
//
// It asks for the token from @BotFather, saves it in the Worker as a secret, tells Telegram where
// the Worker is, and prints the link that makes you the bot's owner. The token goes only to
// Telegram and to your Cloudflare account; it is not written to any file.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const here = new URL(".", import.meta.url);
const worker = readFileSync(new URL("../gift/config.js", here), "utf8").match(/GIFT_API = "(https:[^"]+)"/)?.[1];
if (!worker) stop("The Worker's address is missing in gift/config.js.");

function stop(message) { console.error("\n✖ " + message); process.exit(1); }

// Reads a line without showing it.
function askSecret(question) {
  return new Promise(resolve => {
    const input = process.stdin;
    let value = "";
    process.stdout.write(question);
    if (input.isTTY) input.setRawMode(true);
    input.setEncoding("utf8");
    input.on("data", function read(text) {
      for (const c of text) {
        if (c === "\u0003") { process.stdout.write("\n"); process.exit(1); }
        if (c === "\r" || c === "\n") {
          input.off("data", read);
          if (input.isTTY) input.setRawMode(false);
          input.pause();
          process.stdout.write("\n");
          resolve(value.trim());
          return;
        }
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else if (c >= " ") value += c;
      }
    });
  });
}

const token = await askSecret("Token from @BotFather (it won't be shown): ");
if (!/^\d+:[\w-]{30,}$/.test(token)) stop("That doesn't look like a bot token.");
const derived = purpose => createHmac("sha256", token).update(purpose).digest("hex").slice(0, 40);   // same as telegram.js

async function call(method, params = {}) {
  let j;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params),
    });
    j = await r.json();
  } catch { stop("Can't reach Telegram. Check the internet connection."); }
  if (!j.ok) stop(`Telegram refused ${method}: ${j.description}`);
  return j.result;
}

const me = await call("getMe");
console.log(`✔ The token works: @${me.username}`);

const saved = spawnSync("npx", ["--yes", "wrangler@4", "secret", "put", "BOT_TOKEN"], { cwd: here, input: token, stdio: ["pipe", "ignore", "inherit"] });
if (saved.status !== 0) stop("Cloudflare didn't save the token. Is `npx wrangler login` done?");
console.log("✔ The token is saved in the Worker");

// The new secret takes a few seconds to reach the Worker. An empty update does nothing there.
let answer = "no answer";
for (let i = 0; i < 20; i++) {
  if (i) await new Promise(r => setTimeout(r, 3000));
  try {
    const r = await fetch(worker + "/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": derived("webhook") }, body: "{}" });
    const j = await r.json();
    if (j.ok) { answer = null; break; }
    answer = j.error;
  } catch { answer = "no answer"; }
}
if (answer) stop(`The Worker isn't ready (${answer}). Is the latest version deployed? Then run this again.`);
console.log("✔ The Worker answers");

await call("setWebhook", {
  url: worker + "/telegram", secret_token: derived("webhook"),
  allowed_updates: ["message", "callback_query"], max_connections: 1, drop_pending_updates: true,
});
await call("setMyCommands", { commands: [
  { command: "new", description: "New gift" },
  { command: "gifts", description: "My gifts" },
  { command: "cancel", description: "Cancel" },
  { command: "help", description: "Help" },
] });
console.log("✔ Telegram is connected to the Worker");
console.log(`\nLast step: open this link and press Start. The first person who does it becomes the owner,\nso don't share it:\n\n  https://t.me/${me.username}?start=${derived("owner")}\n`);
