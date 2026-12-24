// Gift process for the recipient's page. No design here: it never touches the page's elements.
//
//   const gift = startGift(({ state, name, note, live }) => { ...draw this state... });
//   gift.open();   // call it when the recipient opens the gift
//
// name = recipient's name or "". note = personal wish, "" if you didn't write one, null if not known yet
// (slow connection). Both are the same in every state.
//
// States the page has to draw (any of them can come first, or come twice):
//   ready    not opened yet; name and note may arrive a moment later
//   waiting  opened, the owner has been or is being notified
//   slow     still waiting after SLOW_AFTER_SEC
//   done     the owner marked it as sent; live = it happened just now
//   failed   the owner could not be notified; open() may be called again
//   badlink  wrong, incomplete or deleted link
//
// To work on a design without the Worker, open the page with #demo (tap -> waiting -> done)
// or #demo=waiting, #demo=slow, #demo=done, #demo=failed, #demo=badlink to see one state.

function startGift(onChange){
  const SLOW_AFTER_SEC = 180;
  const params = new URLSearchParams(location.hash.slice(1));
  // The gift's secret id is after #, so it is never sent to GitHub's servers.
  const g = (params.get("g") || "").trim();
  const demo = params.get("demo");
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let phase = "closed";            // closed -> opening -> waiting -> end
  let name = "", note = null, state = "", slowTimer = null, pollTimer = null, polls = 0;
  const post = demo === null ? postToWorker : demoWorker();

  function emit(newState, live = false){ state = newState; onChange({ state, name, note, live }); }
  function learn(r){               // name and wish may arrive late, or be edited while the page is open
    const changed = name !== r.name || note !== r.note;
    name = r.name; note = r.note;
    return changed;
  }
  function stop(newPhase){ phase = newPhase; clearTimeout(slowTimer); clearTimeout(pollTimer); }
  function ready(){ stop("closed"); emit("ready"); }
  function failed(){ stop("closed"); emit("failed"); }
  function badLink(){ stop("end"); emit("badlink"); }
  function finish(live){ stop("end"); emit("done", live); }

  // Returns the Worker's answer, or null if it couldn't be reached.
  async function postToWorker(path){
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    try{
      // A string body keeps this a "simple" CORS request, no preflight needed.
      const r = await fetch(GIFT_API + path, { method: "POST", body: JSON.stringify({ g }), signal: ctl.signal });
      return { ...await r.json(), status: r.status };
    }catch(e){ return null; }
    finally{ clearTimeout(timer); }
  }

  function demoWorker(){
    let openedAt = 0;
    return async path => {
      if(path === "/open") openedAt = openedAt || Date.now();
      const sent = openedAt && Date.now() - openedAt > 5000;
      return { ok: true, status: 200, name: "Имя", note: "",
               state: sent ? "sent" : openedAt ? "opened" : "new", openedAgo: 0 };
    };
  }

  async function open(openedAgo){
    if(phase !== "closed") return;
    if(!g && demo === null){ badLink(); return; }
    phase = "opening";
    const slowIn = SLOW_AFTER_SEC - openedAgo;
    emit(slowIn > 0 ? "waiting" : "slow");
    if(slowIn > 0) slowTimer = setTimeout(() => emit("slow"), slowIn * 1000);
    for(let i = 0; i < 4; i++){
      if(i) await sleep(2000 * i);
      const r = await post("/open");
      if(r && r.status === 404){ badLink(); return; }
      if(r && r.ok){
        const changed = learn(r);
        if(r.state === "sent"){ finish(true); return; }
        if(changed) emit(state);
        phase = "waiting"; polls = 0;
        schedule();
        return;
      }
    }
    failed();
  }

  // Ask the Worker whether the owner has tapped "Sent". Often at first, then less.
  function schedule(){
    clearTimeout(pollTimer);
    if(phase === "waiting" && document.visibilityState === "visible")
      pollTimer = setTimeout(poll, polls < 100 ? 3000 : 15000);
  }
  async function poll(){
    polls++;
    const r = await post("/gift");
    if(phase !== "waiting") return;
    if(r && r.status === 404){ badLink(); return; }
    if(r && r.ok){
      const changed = learn(r);
      if(r.state === "sent"){ finish(true); return; }
      if(r.state === "new"){ ready(); return; }          // reset by the owner
      if(changed) emit(state);
    }
    schedule();
  }

  async function start(){
    if(demo){                                            // one fixed state, for design work
      name = "Имя"; note = ""; phase = "end";
      emit(demo, demo === "done");
      return;
    }
    if(!g && demo === null){ ready(); return; }
    // Slow connection: don't leave the page empty.
    const fallback = setTimeout(() => { if(phase === "closed") ready(); }, 2500);
    let r = null;
    for(let i = 0; i < 6; i++){                          // the wish is worth a few attempts
      if(i) await sleep(2000 * i);
      if(phase !== "closed") break;
      r = await post("/gift");
      if(r && (r.ok || r.status === 404)) break;
      if(i === 0 && phase === "closed") ready();
    }
    clearTimeout(fallback);
    if(phase !== "closed") return;                       // opened before the answer came
    if(r && r.status === 404){ badLink(); return; }
    if(r && r.ok){
      learn(r);
      if(r.state === "sent"){ finish(false); return; }
      if(r.state === "opened"){ open(r.openedAgo); return; }   // the Worker decides whether to ping again
    }
    ready();
  }

  // Phones pause background pages; check at once when the page comes back.
  document.addEventListener("visibilitychange", () => {
    if(document.visibilityState === "visible" && phase === "waiting"){ clearTimeout(pollTimer); poll(); }
  });
  window.addEventListener("hashchange", () => location.reload());

  start();
  return { open: () => open(0) };
}
