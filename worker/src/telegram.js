// Small client for the Telegram Bot API, and the two secrets derived from the bot's token.

const api = env => env.TELEGRAM_API || "https://api.telegram.org";

// Returns { ok, result } or { ok: false, error }. Never throws.
export async function telegram(env, method, params) {
  const form = params instanceof FormData;
  try {
    const r = await fetch(`${api(env)}/bot${env.BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: form ? undefined : { "Content-Type": "application/json" },
      body: form ? params : JSON.stringify(params),
      signal: AbortSignal.timeout(form ? 25000 : 8000),
    });
    const j = await r.json();
    return j.ok ? { ok: true, result: j.result } : { ok: false, error: `Telegram answered ${j.error_code}: ${j.description}` };
  } catch {
    return { ok: false, error: "Telegram is unreachable" };
  }
}

// The file as a Response, or null.
export async function telegramFile(env, fileId) {
  const file = await telegram(env, "getFile", { file_id: fileId });
  if (!file.ok) return null;
  try {
    const r = await fetch(`${api(env)}/file/bot${env.BOT_TOKEN}/${file.result.file_path}`, { signal: AbortSignal.timeout(20000) });
    return r.ok ? r : null;
  } catch {
    return null;
  }
}

// setup.mjs calculates the same values, so they don't have to be stored anywhere.
//   "webhook"  proves that a request comes from Telegram
//   "owner"    code in the link that makes the first person to open it the owner
export async function derived(env, purpose) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(env.BOT_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(purpose)));
  return Array.from(mac.slice(0, 20), b => b.toString(16).padStart(2, "0")).join("");
}
