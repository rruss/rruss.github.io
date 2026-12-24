// The printed card: preview, editing, printing. Opened from the Telegram bot.
// The picture you see is exactly what is printed and sent to the chat: everything is drawn on one canvas.

const $ = id => document.getElementById(id);
const MM = 2008 / 85;                      // canvas pixels per millimetre (600 dpi)
const W = 85, H = 55, EDGE = 4;
const FONT = '-apple-system, "Segoe UI", Roboto, Arial, sans-serif';

// Telegram adds its own data to the part after #, so look for ours anywhere in it.
const param = name => (location.hash.match(new RegExp(`[#&?]${name}=([a-z0-9]{16})(?![a-z0-9])`)) || [])[1] || "";
const g = param("g"), k = param("k");
const inTelegram = location.hash.includes("tgWebApp");

let qr = [], photo = null;
const design = () => ({
  pos: document.querySelector("[name=pos]:checked").value,
  shift: Number($("shift").value), big: $("big").value.trim(), small: $("small").value.trim(),
});

function say(text, kind){ $("status").textContent = text; $("status").className = kind || ""; }
const post = (path, body) => fetch(GIFT_API + path, { method: "POST", body });

// ---- drawing, all sizes in millimetres ----
const ctx = $("card").getContext("2d");
function box(x, y, w, h, r, color){
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x * MM, y * MM, w * MM, h * MM, r * MM); ctx.fill();
}
function lines(text, width){
  const out = [];
  for(const word of text.split(/\s+/).filter(Boolean)){
    const last = out.at(-1), joined = last === undefined ? word : last + " " + word;
    if(last !== undefined && ctx.measureText(joined).width <= width * MM) out[out.length - 1] = joined;
    else out.push(word);
  }
  return out;
}
// Text block that shrinks until it fits the width and height.
function layout(d, width, height, scale){
  for(let s = scale; ; s *= .94){
    const parts = [
      { text: "🎁", size: 7 * s, weight: 400, gap: 0 },
      { text: d.big, size: 5 * s, weight: 700, gap: 2 * s },
      { text: d.small, size: 3.1 * s, weight: 400, gap: 1.8 * s },
    ].filter(p => p.text);
    let total = 0, fits = true;
    for(const p of parts){
      ctx.font = `${p.weight} ${p.size * MM}px ${FONT}`;
      p.lines = lines(p.text, width);
      if(p.lines.some(l => ctx.measureText(l).width > width * MM)) fits = false;
      total += p.lines.length * p.size * 1.22 + p.gap;
    }
    if((fits && total <= height) || s < .3) return { parts, total };
  }
}
function draw(){
  const d = design(), side = d.pos === "left" || d.pos === "right";
  const right = d.pos === "right" || d.pos.endsWith("r") && !side, top = d.pos.startsWith("t");

  ctx.fillStyle = "#0e1726"; ctx.fillRect(0, 0, W * MM, H * MM);
  if(photo){
    const s = Math.max(W * MM / photo.width, H * MM / photo.height), w = photo.width * s, h = photo.height * s;
    ctx.drawImage(photo, (W * MM - w) * d.shift / 100, (H * MM - h) * d.shift / 100, w, h);
  }

  // The QR code always has its own white square with a margin of four modules, so it scans on any picture.
  const size = side ? 46 : 34, module = size / (qr.length + 8);
  const x = right ? W - EDGE - size : EDGE, y = side ? (H - size) / 2 : top ? EDGE : H - EDGE - size;

  const width = W - size - EDGE * 3, tx = right ? EDGE : EDGE * 2 + size;
  const { parts, total } = layout(d, width, H - EDGE * 2, side ? 1 : 1.25);
  if(photo && (d.big || d.small)){          // darken the side with the text
    const grad = ctx.createLinearGradient(right ? 0 : W * MM, 0, right ? (tx + width + 6) * MM : (tx - 6) * MM, 0);
    grad.addColorStop(0, "#060b16d0"); grad.addColorStop(.72, "#060b16a0"); grad.addColorStop(1, "#060b1600");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W * MM, H * MM);
  }
  if(!photo || d.big || d.small){
    let ty = side ? (H - total) / 2 : top ? EDGE + 1 : H - EDGE - 1 - total;
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    parts.forEach((p, i) => {
      ctx.font = `${p.weight} ${p.size * MM}px ${FONT}`;
      ctx.fillStyle = p.weight === 700 ? "#fff6e6" : "#d5dbe6";
      ty += p.gap;
      for(const line of p.lines){ ctx.fillText(line, tx * MM, (ty + p.size * .61) * MM); ty += p.size * 1.22; }
    });
  }

  box(x, y, size, size, 2, "#fff");
  ctx.fillStyle = "#000";
  const px = i => Math.round(i * MM);
  qr.forEach((row, r) => [...row].forEach((bit, c) => {
    if(bit !== "1") return;
    const x0 = px(x + (c + 4) * module), y0 = px(y + (r + 4) * module);
    ctx.fillRect(x0, y0, px(x + (c + 5) * module) - x0, px(y + (r + 5) * module) - y0);
  }));
}

// JPEG that says it is 600 dpi, so programs print it at 85 × 55 mm by themselves.
async function jpeg(){
  const blob = await new Promise(r => $("card").toBlob(r, "image/jpeg", .93));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if(String.fromCharCode(...bytes.slice(6, 10)) === "JFIF") bytes.set([1, 600 >> 8, 600 & 255, 600 >> 8, 600 & 255], 13);
  return new Blob([bytes], { type: "image/jpeg" });
}

async function loadPhoto(){
  const r = await post("/card/photo", JSON.stringify({ g, k }));
  if(!r.ok) throw 0;
  const url = URL.createObjectURL(await r.blob()), img = new Image();
  img.src = url;
  await img.decode();
  photo = img;
  // The slider moves the picture along the side that doesn't fit.
  $("shiftBox").hidden = Math.abs(img.width / img.height - W / H) < .02;
}

async function start(){
  let j;
  try{ j = await (await post("/card", JSON.stringify({ g, k }))).json(); }
  catch(e){ $("title").textContent = "Can't load the card"; say("Check the internet connection and open it again.", "err"); return; }
  if(!j.ok){ $("title").textContent = "This card doesn't exist"; say("Open it again from the bot: My gifts → the gift → Card.", "err"); return; }

  qr = j.qr;
  $("title").textContent = "Card for " + j.label;
  $("who").textContent = "✂ For: " + j.label;
  document.querySelector(`[name=pos][value=${j.design.pos}]`).checked = true;
  $("shift").value = j.design.shift; $("big").value = j.design.big; $("small").value = j.design.small;
  if(j.hasPhoto){
    say("Loading your picture…");
    try{ await loadPhoto(); say(""); }
    catch(e){ say("Your picture couldn't be loaded. Send it to the bot again.", "err"); }
  }
  draw();
  $("card").hidden = $("form").hidden = false;
  $("print").hidden = $("tip").hidden = inTelegram;      // printing doesn't work inside Telegram
}

$("form").addEventListener("input", draw);
$("form").addEventListener("submit", async e => {
  e.preventDefault();
  $("save").disabled = true;
  say("Sending…");
  try{
    draw();
    const form = new FormData(), d = design();
    form.set("g", g); form.set("k", k);
    for(const name in d) form.set(name, d[name]);
    form.set("image", await jpeg(), "card.jpg");
    const j = await (await post("/card/save", form)).json();
    if(!j.ok) throw new Error(j.error);
    say("Saved. The finished card is in your chat with the bot.", "ok");
  }catch(err){ say("Not sent: " + (err.message || "no connection") + ". Try again.", "err"); }
  $("save").disabled = false;
});
$("print").addEventListener("click", () => print());
window.addEventListener("hashchange", () => location.reload());
start();
