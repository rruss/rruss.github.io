// Logic of setup.html. The page may look any way you like as long as it keeps the element ids
// used here; the rows of the gift list are built in row().

const $ = id => document.getElementById(id);
const store = {
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
  set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} }
};
function randomTopic(){
  const a = "abcdefghijkmnpqrstuvwxyz23456789";   // 32 characters, so % has no bias
  return "gift-" + Array.from(crypto.getRandomValues(new Uint8Array(18)), x => a[x % 32]).join("");
}

// The phone gets the topic in #t=...; take it and remove it from the address bar.
const incoming = new URLSearchParams(location.hash.slice(1)).get("t");
if(incoming) history.replaceState(null, "", location.pathname);
const topicIn = $("topic");
topicIn.value = incoming || store.get("setup:topic") || randomTopic();
const topic = () => topicIn.value.trim();
store.set("setup:topic", topic());

let gifts = [], pageUrl = "", selected = null, editing = null, seq = 0, testing = false;

function say(el, msg, ok){ el.textContent = msg; el.className = "status " + (ok ? "ok" : "err"); }
const status = (msg, ok) => say($("status"), msg, ok);

async function api(action, extra){
  const mine = ++seq;
  let r, j;
  try{
    if(!GIFT_API) throw 0;
    r = await fetch(GIFT_API + "/admin", { method: "POST", body: JSON.stringify({ ...extra, topic: topic(), action }) });
    j = await r.json();
  }catch(e){ j = { ok: false, error: GIFT_API ? "can't reach the Worker. Is it deployed, and is the address in config.js right?" : "GIFT_API is empty in config.js" }; }
  if(j.ok && action === "create") selected = j.id;
  if(j.ok && mine === seq){                // ignore answers that arrive out of order
    gifts = j.gifts; pageUrl = j.pageUrl;
    render();
  }
  return j;
}
async function refresh(){
  const j = await api("list");
  say($("conn"), j.ok ? "Connected to the Worker." : "Not connected: " + j.error, j.ok);
  if(!j.ok && gifts.length){ gifts = []; render(); }
  if(testing && j.testOk){ testing = false; say($("testStatus"), "The Sent ✅ button works. Everything is connected.", true); }
}

const link = gift => pageUrl + "#g=" + gift.id;
const label = gift => gift.name || "Gift " + gift.id.slice(0, 4);
function badge(gift){
  const at = t => " " + new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if(gift.sentAt) return ["sent", "Sent" + at(gift.sentAt)];
  if(gift.notifiedAt) return ["opened", "Opened" + at(gift.openedAt)];
  if(gift.openedAt) return ["failed", "Opened, notification failed"];
  return ["", "Not opened"];
}

let drawn = "";
function render(){
  if(!gifts.some(x => x.id === selected)) selected = gifts.length ? gifts[0].id : null;
  const key = JSON.stringify([gifts, selected, pageUrl]);
  if(key === drawn) return;                // keep focus and card edits when nothing changed
  drawn = key;
  if(editing && !gifts.some(x => x.id === editing)) stopEdit();
  $("list").replaceChildren(...gifts.map(row));
  const gift = gifts.find(x => x.id === selected);
  $("printArea").hidden = !gift;
  if(!gift) return;
  $("who").textContent = "✂ For: " + label(gift);
  if($("qr").dataset.link !== link(gift)){
    $("qr").dataset.link = link(gift);
    drawQr($("qr"), link(gift), 600);
  }
}
function drawQr(el, text, size){
  el.replaceChildren();
  new QRCode(el, { text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
  el.removeAttribute("title");
}
function el(tag, cls, text){ const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; }
function row(gift){
  const box = el("div", "gift-row" + (gift.id === selected ? " sel" : ""), "");
  const top = el("div", "top", ""), [cls, text] = badge(gift);
  top.append(el("span", "", label(gift)), el("span", "badge " + cls, text));
  const btns = el("div", "btns", "");
  const add = (text, fn) => { const b = el("button", "ghost", text); b.type = "button"; b.onclick = fn; btns.append(b); };
  add("Show card", () => { selected = gift.id; render(); $("printArea").scrollIntoView({ behavior: "smooth" }); });
  add("Open page", () => window.open(link(gift), "_blank", "noopener"));
  add("Copy link", () => copy(link(gift)));
  add("Edit", () => startEdit(gift));
  if(!gift.sentAt) add("Mark as sent ✅", () => act("sent", gift, `Tell ${label(gift)}'s page that the gift has been sent?`));
  if(gift.openedAt || gift.sentAt) add("Reset", () => act("reset", gift, `Reset “${label(gift)}” to Not opened? Do this only after a rehearsal.`));
  add("Delete", () => act("delete", gift, `Delete “${label(gift)}”? A printed card for this gift will stop working for good.`));
  box.append(top);
  if(gift.note) box.append(el("div", "note", gift.note));
  box.append(btns);
  return box;
}
async function act(action, gift, question){
  if(!confirm(question)) return;
  const j = await api(action, { id: gift.id });
  status(j.ok ? "Done." : "Failed: " + j.error, j.ok);
}

function startEdit(gift){
  editing = gift.id;
  $("name").value = gift.name; $("note").value = gift.note;
  $("formTitle").textContent = "Edit gift: recipient's name (optional)";
  $("save").textContent = "Save changes"; $("cancel").hidden = false;
  $("name").focus();
}
function stopEdit(){
  editing = null;
  $("form").reset();
  $("formTitle").textContent = "New gift: recipient's name (optional)";
  $("save").textContent = "Add gift"; $("cancel").hidden = true;
}
$("cancel").onclick = stopEdit;
$("form").onsubmit = async e => {
  e.preventDefault();
  $("save").disabled = true;
  const j = await api(editing ? "edit" : "create", { id: editing, name: $("name").value, note: $("note").value });
  $("save").disabled = false;
  status(j.ok ? "Saved." : "Failed: " + j.error, j.ok);
  if(j.ok) stopEdit();
};

async function copy(text){
  try{ await navigator.clipboard.writeText(text); status("Copied.", true); }
  catch(e){ prompt("Copy this:", text); }
}
$("copyTopic").onclick = () => copy(topic());
function hidePhone(){ $("phoneBox").hidden = true; $("phoneQr").replaceChildren(); }
$("showPhone").onclick = () => {
  if(!$("phoneBox").hidden){ hidePhone(); return; }
  drawQr($("phoneQr"), location.origin + location.pathname + "#t=" + encodeURIComponent(topic()), 200);
  $("phoneBox").hidden = false;
};
function topicChanged(){ store.set("setup:topic", topic()); hidePhone(); refresh(); }
topicIn.addEventListener("change", topicChanged);
$("regen").onclick = () => {
  if(!confirm("Make a new topic? You'll need to subscribe to it in ntfy and update the Worker's TOPIC secret. Printed QR codes keep working.")) return;
  topicIn.value = randomTopic(); topicChanged();
};

$("test").onclick = async () => {
  $("test").disabled = true;
  const j = await api("test");
  testing = j.ok;
  say($("testStatus"), j.ok ? "Sent to ntfy. Now tap Sent ✅ on your phone; this line will change." : "Failed: " + j.error, j.ok);
  $("test").disabled = false;
};
$("print").onclick = () => window.print();
$("dl").onclick = () => {
  // Add the white margin that scanners need; the raw canvas has none.
  const src = $("qr").querySelector("canvas"), c = document.createElement("canvas");
  c.width = c.height = 760;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 760, 760); ctx.drawImage(src, 80, 80, 600, 600);
  const gift = gifts.find(x => x.id === selected), a = document.createElement("a");
  a.href = c.toDataURL("image/png"); a.download = "gift-qr-" + label(gift).replace(/[^\p{L}\p{N}]+/gu, "-") + ".png"; a.click();
};

refresh();
setInterval(() => { if(document.visibilityState === "visible") refresh(); }, 5000);
document.addEventListener("visibilitychange", () => { if(document.visibilityState === "visible") refresh(); });
