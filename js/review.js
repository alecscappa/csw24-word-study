// ---------- Games and Review: games kept on this device (played here, typed in, or loaded from a .gcg file or
// Woogles) and reviewed in full by Macondo through the reviewer on the Mac (reviewer/reviewer.mjs). Until a game has
// a full review, each turn gets a quick check from our own engine ----------
const RV_HELPER = "http://127.0.0.1:8190";
let GAMES = store.get("games", []);
const gamesSave = () => store.set("games", GAMES);
const gameById = id => GAMES.find(g => g.id === id);
const newGameId = () => Date.now().toString(36) + rnd(1e6).toString(36);

// ---- .gcg files: the standard game record, which Woogles and Macondo use too. A play reads ">nick: RACK 8D WORD +30 30",
// "8D" across from row 8 column D, "D8" down; "." in the word is a tile already on the board, small letters are blanks
const gcgSquares = (at, word) => {
  let m, r, c, d = 0;
  if (m = at.match(/^(\d{1,2})([A-O])$/i)) { r = +m[1] - 1; c = m[2].toUpperCase().charCodeAt(0) - 65; }
  else if (m = at.match(/^([A-O])(\d{1,2})$/i)) { r = +m[2] - 1; c = m[1].toUpperCase().charCodeAt(0) - 65; d = 1; }
  else return null;
  const sq = [...word].map((ch, k) => [d ? (r + k) * 15 + c : r * 15 + c + k, ch]);
  return sq.every(([i]) => i >= 0 && i < 225) && (d || c + word.length <= 15) ? { sq, start: sq[0][0], dir: d } : null;
};
function gcgParse(text) {
  const g = { names: ["Player 1", "Player 2"], nicks: [], lexicon: "", ev: [] };
  let board = ".".repeat(225);
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trim(); let m;
    if (m = l.match(/^#player([12])\s+(\S+)\s*(.*)$/)) { g.nicks[m[1] - 1] = m[2]; g.names[m[1] - 1] = m[3].trim() || m[2]; continue; }
    if (m = l.match(/^#lexicon\s+(\S+)/)) { g.lexicon = m[1]; continue; }
    // a swap of tiles nobody saw goes to Macondo as a pass, with a note saying how many
    if (m = l.match(/^#note\s+Swapped (\d) unknown tiles?/i)) { const e = g.ev[g.ev.length - 1]; if (e?.k === "pass") e.n = +m[1]; continue; }
    if (!(m = l.match(/^>([^:]+):\s*(.*)$/))) continue;
    const nick = m[1].trim(), f = m[2].trim().split(/\s+/);
    let p = g.nicks.indexOf(nick);
    if (p < 0) { p = g.nicks.length < 2 ? g.nicks.push(nick) - 1 : 0; if (g.names[p].startsWith("Player")) g.names[p] = nick; }
    const tot = +f[f.length - 1], s = +f[f.length - 2].replace("+", "");
    const e = { p, rack: f[0].replace(/[()]/g, ""), before: board, s, tot };
    if (f[0].startsWith("(") || /^\(\w*\)$/.test(f[1] || "") && f[1] !== "(challenge)" && f[1] !== "(time)") { e.k = "end"; e.x = f[0].startsWith("(") ? e.rack : f[1].replace(/[()]/g, ""); }
    else if (f[1] === "(challenge)") e.k = "bonus";
    else if (f[1] === "(time)") e.k = "time";
    else if (f[1] === "--") { e.k = "off"; const last = [...g.ev].reverse().find(x => x.k === "play"); if (last) { board = last.before; last.off = true; } }
    else if (f[1] && f[1].startsWith("-")) { e.k = f[1] === "-" ? "pass" : "swap"; e.x = f[1].slice(1); }
    else {
      const q = gcgSquares(f[1] || "", f[2] || "");
      if (!q) continue;
      e.k = "play"; e.at = f[1].toUpperCase(); e.raw = f[2]; e.start = q.start; e.dir = q.dir;
      const a = [...board]; e.t = [];
      for (const [i, ch] of q.sq) if (ch !== ".") { a[i] = ch; e.t.push([i, ch.toUpperCase().charCodeAt(0) - 65, ch === ch.toLowerCase() ? 1 : 0]); }
      board = a.join("");
      e.w = q.sq.map(([i, ch]) => ch === "." ? e.before[i] : ch).join("");
    }
    g.ev.push(e);
  }
  g.board = board;
  g.scores = [0, 1].map(p => [...g.ev].reverse().find(e => e.p === p)?.tot ?? 0);
  // the turns Macondo reviews: plays, swaps and passes, in order
  g.moves = g.ev.filter(e => ["play", "swap", "pass"].includes(e.k));
  return g;
}
// a rack for a line whose rack isn't known (a pass, a swap of unseen tiles, a time penalty): Macondo needs one it can
// take from the bag, so the letter with the most copies not yet on the board (never ?, as both blanks may be down)
const gcgStandIn = board => { const n = { ...BAG }; for (const c of board || "") if (n[c]) n[c]--; return Object.keys(n).reduce((a, c) => n[c] > n[a] ? c : a); };
// a game from the app's log (Play, or typed in), written as a .gcg file
function gcgFromLog(names, log) {
  const nick = [0, 1].map(p => (names[p] || "Player " + (p + 1)).replace(/[^\w-]+/g, "_").slice(0, 20) || "p" + (p + 1));
  if (nick[0] === nick[1]) nick[1] += "2";
  const out = ["#character-encoding UTF-8", "#lexicon CSW24", `#player1 ${nick[0]} ${names[0]}`, `#player2 ${nick[1]} ${names[1]}`];
  for (const e of log) {
    const who = `>${nick[e.p]}:`, rack = sortRack(e.before?.rack || (e.t || []).map(t => t[2] ? "?" : AZ[t[1]]).join("") || e.x || gcgStandIn(e.before?.board));
    if (e.k === "play" || e.k === "off") {
      const q = gcgSquares(e.at, e.w); if (!q) continue;
      const placed = new Set(e.t.map(t => t[0]));
      const w = q.sq.map(([i], k) => placed.has(i) ? (e.t.find(t => t[0] === i)[2] ? e.w[k].toLowerCase() : e.w[k].toUpperCase()) : ".").join("");
      out.push(`${who} ${rack} ${e.at} ${w} +${e.s} ${e.k === "off" ? e.tot + e.s : e.tot}`);
      if (e.k === "off") out.push(`${who} ${rack} -- -${e.s} ${e.tot}`);
    } else if (e.k === "swap" && e.n) out.push(`${who} ${rack} - +0 ${e.tot}`, `#note Swapped ${e.n} unknown tile${e.n === 1 ? "" : "s"}`);
    else if (e.k === "swap") out.push(`${who} ${rack} -${sortRack(e.x)} +0 ${e.tot}`);
    else if (e.k === "time") out.push(`${who} ${rack} (time) ${e.s} ${e.tot}`);
    else if (e.k === "bonus") out.push(`${who} ${rack} (challenge) +${e.s} ${e.tot}`);
    else if (e.k === "pass") out.push(`${who} ${rack} - +0 ${e.tot}`);
    else if (e.k === "out") out.push(`${who} (${sortRack(e.x)}) +${e.s} ${e.tot}`);
    else if (e.k === "left") out.push(`${who} (${sortRack(e.x) || ""}) ${e.s} ${e.tot}`);
  }
  return out.join("\n") + "\n";
}
function gameAdd(src, gcg, extra = {}) {
  const P = gcg ? gcgParse(gcg) : null;
  const g = { id: newGameId(), at: Date.now(), src, gcg: gcg || "", names: P ? P.names : extra.names || ["?", "?"], scores: P ? P.scores : [0, 0], review: null, job: null, ...extra };
  GAMES.unshift(g); gamesSave();
  return g;
}

// ---- the reviewer on the Mac
let rvHelper = null;   // null = not asked yet, false = not running, true = ready
async function rvFetch(path, opts = {}) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), opts.wait || 2500);
  try {
    const r = await fetch(RV_HELPER + path, { ...opts, signal: c.signal, headers: opts.body ? { "Content-Type": "application/json" } : {} });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "The reviewer said no");
    return j;
  } finally { clearTimeout(t); }
}
async function rvCheck() {
  try { const s = await rvFetch("/status", { wait: 1500 }); rvHelper = !!s.macondo; } catch { rvHelper = false; }
  return rvHelper;
}
const rvSpeed = () => store.get("reviewSpeed", "full");
// games saved before gcgStandIn had ? as the rack of a pass or time penalty, which Macondo can't take once both
// blanks are down: give those lines a letter still unseen at that point
const gcgMend = gcg => {
  const L = gcg.split("\n");
  L.forEach((l, i) => { const m = l.match(/^(>[^:]+:\s+)\?(\s+(?:-\s|\(time\)))/); if (m) L[i] = m[1] + gcgStandIn(gcgParse(L.slice(0, i).join("\n")).board) + l.slice(m[0].length - m[2].length); });
  return L.join("\n");
};
async function rvStart(g) {
  if (g.gcg && !g.woog) { const m = gcgMend(g.gcg); if (m !== g.gcg) { g.gcg = m; gamesSave(); } }
  try {
    const j = await rvFetch("/review", { method: "POST", body: JSON.stringify(g.woog ? { woogles: g.woog, speed: rvSpeed() } : { gcg: g.gcg, speed: rvSpeed() }) });
    g.job = { id: j.id, state: j.state, done: 0, total: 0, speed: rvSpeed() }; g.err = ""; gamesSave(); rvWatch();
  } catch (e) { g.err = e.name === "AbortError" || e instanceof TypeError ? "The reviewer on the Mac isn't running." : e.message; gamesSave(); }
}
// keep only what the review page shows (a whole Macondo review is about 70KB a game)
const rvTrim = r => ({
  turns: (r.turns || []).map(t => ({ n: t.turnNumber, who: t.playerName, rack: t.rack, bag: t.tilesInBag ?? 0, phase: (t.phase || "").replace("PHASE_", ""),
    played: t.playedMove, ps: t.playedScore, best: t.optimalMove, bs: t.optimalScore, loss: t.winProbLoss ?? null, spread: t.spreadLoss ?? null,
    size: t.mistakeSize || "", phony: !!t.isPhony, missed: !!t.missedChallenge, blown: !!t.blownEndgame, bingo: !!t.missedBingo,
    tops: (t.topSimPlays || []).slice(0, 6).map(p => [p.moveDescription, p.score, p.leave || "", p.winProb ?? null, p.equity ?? null]),
    final: t.principalVariation?.finalSpread ?? null })),
  sums: (r.playerSummaries || []).map(s => ({ who: s.playerName, turns: s.turnsPlayed, best: s.optimalMoves, loss: s.avgWinProbLoss, mi: s.mistakeIndex, elo: Math.round(s.estimatedElo || 0), bingos: s.availableBingos })),
  at: Date.now(), version: r.analyzerVersion || ""
});
let rvTimer = 0;
function rvWatch() {
  clearTimeout(rvTimer);
  const live = GAMES.filter(g => g.job);
  if (!live.length) return;
  rvTimer = setTimeout(async () => {
    for (const g of live) {
      try {
        const j = await rvFetch("/review/" + g.job.id);
        if (j.state === "done") {
          g.review = rvTrim(j.result); g.review.speed = g.job.speed; g.job = null; g.err = "";
          if (j.gcg && (!g.gcg || g.woog)) { g.gcg = j.gcg; const P = gcgParse(j.gcg); g.names = P.names; g.scores = P.scores; }
        } else if (j.state === "error" || j.state === "stopped") { g.err = j.error || "The review stopped."; g.job = null; }
        else Object.assign(g.job, { state: j.state, done: j.done, total: j.total, queued: j.queued });
      } catch (e) { if (!(e.name === "AbortError" || e instanceof TypeError)) { g.err = e.message; g.job = null; } }
    }
    gamesSave(); rvRedraw(); rvWatch();
  }, 2500);
}
// redraw the games list or review page if it's open, keeping the scroll
function rvRedraw() {
  const h = location.hash;
  if (h !== "#board" && h !== "#board/games" && !h.startsWith("#board/rv-")) return;
  const y = scrollY; VIEWS.board(h.slice(7)); scrollTo(0, y);
}

// ---- the games list
const rvSeg = () => boardSeg("games");
const srcName = { app: "Played in the app", typed: "Typed in", gcg: "From a .gcg file", woogles: "Woogles" };
const fmtDay = t => { const d = new Date(t); return [d.getDate(), d.toLocaleString("en", { month: "short" })]; };
// which seat is "you": the player called You, else the first player
const whose = n => /^you$/i.test(n) ? "Your" : esc(n) + "'s";
const youOf = g => Math.max(0, g.names.findIndex(n => /^you$/i.test(n)));
function gameRowHTML(g) {
  const [day, mon] = fmtDay(g.at), [a, b] = g.scores, y = youOf(g), won = g.scores[y] > g.scores[1 - y], tied = a === b;
  const sum = g.review?.sums.find(s => s.who === gcgParse(g.gcg).nicks[y]) || g.review?.sums[y];
  let right;
  if (g.job) right = `<button class="btn sm" data-gstop="${g.id}">Stop</button>`;
  else if (g.review) right = `<span class="rvmi"><b>${sum ? sum.mi.toFixed(1) : "–"}</b>mistakes</span>`;
  else if (rvHelper) right = `<button class="btn sm primary" data-greview="${g.id}">Review</button>`;
  else right = `<span class="small rvwait">${g.woog && !g.gcg ? "Needs the Mac" : "Quick check"}</span>`;
  const job = g.job ? `<div class="rvprog"><span class="simbar"><i style="width:${g.job.total ? (g.job.done / g.job.total * 100).toFixed(0) : 2}%"></i></span><span class="small">${g.job.state === "queued" ? "Waiting its turn" : g.job.total ? `Reviewing · turn ${g.job.done} of ${g.job.total}` : "Starting the review"}</span></div>` : "";
  return `<div class="rvrow"><a href="#board/rv-${g.id}" class="rvwhen"><b>${day}</b>${mon}</a>
    <a href="#board/rv-${g.id}" class="rvwho"><b>${esc(g.names[0])} v ${esc(g.names[1])}</b><span class="rvsub">${g.gcg ? `<span class="rvres ${tied ? "" : won ? "w" : "l"}">${a}–${b}</span>` : ""}<span>${srcName[g.src] || ""}</span></span>${job}${g.err ? `<span class="small bad">${esc(g.err)}</span>` : ""}</a>
    <div class="rvright">${right}</div></div>`;
}
function viewGames() {
  const status = rvHelper === null ? `<span class="rvmac">Looking for the Mac…</span>` : rvHelper ? `<span class="rvmac on">Macondo ready</span>` : `<span class="rvmac">Reviewer not running</span>`;
  $("#view").innerHTML = `${rvSeg()}
  <div class="card rvgames"><div class="rvhead"><h2 class="lbl">Games</h2>${status}</div>
    <div class="rvadd">
      <a class="rvaddb" href="#board/play"><b>Play in the app</b><span>v the computer or a friend</span></a>
      <a class="rvaddb" href="#board/type"><b>Type in a game</b><span>from a real-life board</span></a>
      <label class="rvaddb"><b>Load a .gcg file</b><span>Woogles, cross-tables, Quackle</span><input type="file" id="rvFile" accept=".gcg,.txt,.json,text/plain,application/json" hidden></label>
      <button type="button" class="rvaddb" id="rvWoogBtn"><b>Woogles link</b><span>paste the game's address</span></button>
    </div>
    <div class="rvwoog" id="rvWoog" hidden><input id="rvWoogIn" class="arack" placeholder="https://woogles.io/game/…" autocomplete="off" spellcheck="false"><button class="btn primary" id="rvWoogGo">Add</button></div>
    <p class="small bad" id="rvMsg" hidden></p>
    <div class="rvlist">${GAMES.length ? GAMES.map(gameRowHTML).join("") : `<p class="empty">No games yet. Play one, type one in, or load a .gcg file.</p>`}</div>
  </div>
  <div class="card"><h2 class="lbl">Full reviews</h2>
    <p class="small" style="margin:0 0 10px">${rvHelper ? "Reviews run on this Mac with Macondo: a look ahead on every turn and the endgame solved exactly." : `Full reviews run on the Mac with Macondo. On the Mac, start it once with <code>reviewer/install.sh</code> and it runs at every login. Games added on a phone can be sent to the Mac with the file buttons below.`}</p>
    <div class="fs"><h2 class="lbl">Review speed</h2><div class="seg">${[["full", "Full speed"], ["gentle", "Gentle"]].map(([k, n]) => `<button type="button" class="btn ${rvSpeed() === k ? "on" : ""}" data-rvs="${k}">${n}</button>`).join("")}</div>
      <p class="small" style="margin:6px 0 0">${rvSpeed() === "full" ? "About 2 minutes a game. Uses every core, so the Mac is busy meanwhile." : "Several times longer, but the Mac stays smooth: it only uses what's spare."}</p></div>
    <div class="fs"><h2 class="lbl">Move games between devices</h2><div class="row"><button class="btn" id="rvSave" ${GAMES.length ? "" : "disabled"}>Save games to a file</button><label class="btn">Load games file<input type="file" id="rvLoad" accept=".json,application/json" hidden></label></div>
      <p class="small" style="margin:6px 0 0">Reviews come too. AirDrop the file or put it in iCloud Drive, then load it on the other device.</p></div>
  </div>`;
  const msg = t => { const m = $("#rvMsg"); m.textContent = t; m.hidden = !t; };
  $("#rvWoogBtn").onclick = () => { $("#rvWoog").hidden = false; $("#rvWoogIn").focus(); };
  $("#rvWoogGo").onclick = () => {
    const v = $("#rvWoogIn").value.trim(), id = (v.match(/woogles\.io\/game\/([A-Za-z0-9]+)/) || v.match(/^([A-Za-z0-9]{6,})$/) || [])[1];
    if (!id) return msg("That doesn't look like a Woogles game link.");
    const g = gameAdd("woogles", "", { woog: id, names: ["Woogles game", id] });
    if (rvHelper) rvStart(g).then(rvRedraw); else viewGames();
  };
  $("#rvFile").onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    const text = await f.text(), P = gcgParse(text);
    if (!P.moves.length) return msg("Couldn't find any plays in that file.");
    if (P.lexicon && !/CSW/i.test(P.lexicon)) msg(`That game was played with ${P.lexicon}; reviews here use CSW24.`);
    const g = gameAdd("gcg", text); location.hash = "board/rv-" + g.id;
  };
  $("#view").querySelectorAll("[data-rvs]").forEach(b => b.onclick = () => { store.set("reviewSpeed", b.dataset.rvs); viewGames(); });
  $("#view").querySelectorAll("[data-greview]").forEach(b => b.onclick = async () => { const g = gameById(b.dataset.greview); await rvStart(g); rvRedraw(); });
  $("#view").querySelectorAll("[data-gstop]").forEach(b => b.onclick = async () => {
    const g = gameById(b.dataset.gstop); try { await rvFetch(`/review/${g.job.id}/stop`, { method: "POST", body: "{}" }); } catch {}
    g.job = null; gamesSave(); viewGames();
  });
  $("#rvSave").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ csw24games: 1, games: GAMES.map(g => ({ ...g, job: null })) })], { type: "application/json" }));
    a.download = `csw24-games-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $("#rvLoad").onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text()); if (!Array.isArray(d.games)) throw 0;
      for (const g of d.games) { const old = gameById(g.id); if (!old) GAMES.push(g); else if (g.review && !old.review) Object.assign(old, { review: g.review, gcg: g.gcg || old.gcg, names: g.names, scores: g.scores }); }
      GAMES.sort((a, b) => b.at - a.at); gamesSave(); viewGames();
    } catch { msg("That isn't a games file from this app."); }
  };
  if (!rvHelper) { const was = rvHelper; rvCheck().then(ok => { if (ok !== was) rvRedraw(); }); }
  rvWatch();
}

// ---- the review page: the board on the left, the review on the right (the phone stacks them)
const RVS = { id: "", turn: 0, best: true, quick: {} };
const rvMoveTiles = (mv, before) => {
  // a Macondo play like "8D VOWEL" or "D8 .IGIA" as board tiles; a swap or pass has none
  const [at, w] = String(mv || "").trim().split(/\s+/), q = w && gcgSquares(at, w);
  if (!q) return null;
  return new Map(q.sq.filter(([i, ch]) => ch !== "." && before[i] === ".").map(([i, ch]) => [i, { ch: ch.toUpperCase(), b: ch === ch.toLowerCase() }]));
};
// the word a play makes, through-tiles filled in, blanks marked
const rvWord = (mv, before) => {
  const [at, w] = String(mv || "").trim().split(/\s+/), q = w && gcgSquares(at, w);
  if (!q) { const s = String(mv || "").replace(/[()]/g, "").trim(), x = s.match(/^(?:exch(?:ange)?\s+|-)([A-Z?]+)$/i);
    return `<b class="rvw">${esc(x ? "Swap " + x[1] : /^(pass|-)$/i.test(s) ? "Pass" : s)}</b>`; }
  return `<b class="rvw">${q.sq.map(([i, ch]) => { const c = ch === "." ? before[i] : ch; return c === c.toLowerCase() ? `<i>${c.toUpperCase()}</i>` : c; }).join("")}</b>`;
};
const rvAt = mv => String(mv || "").trim().split(/\s+/)[0];
const GRADES = { "": ["Best play", "opt"], SMALL: ["Small mistake", "sm"], MEDIUM: ["Medium mistake", "md"], LARGE: ["Large mistake", "lg"] };
const rvGrade = t => t ? GRADES[t.size] || GRADES[""] : null;
const pct = v => v == null ? "–" : (v * 100).toFixed(v < .1 && v > 0 ? 1 : 0) + "%";
const rvTiles = rack => `<div class="tiles mini rvrack">${[...rack].map(ch => `<div class="tile${ch === "?" ? " blank" : ""}">${ch === "?" ? "" : `${ch}<sub>${VALUES[ch]}</sub>`}</div>`).join("")}</div>`;

// the chance of winning for the first player after each turn, from the win chance of each play made
function rvWinLine(P, R) {
  const win = [.5];
  P.moves.forEach((e, k) => {
    const t = R.turns[k]; let w = null;
    if (t) { const mine = t.tops.find(p => p[0].trim() === t.played.trim()); w = mine?.[3] ?? (t.tops[0]?.[3] != null && t.loss != null ? t.tops[0][3] - t.loss : null); }
    const prev = win[k];
    win.push(w == null ? prev : e.p === 0 ? w : 1 - w);
  });
  const [a, b] = P.scores; win[win.length - 1] = a > b ? 1 : a < b ? 0 : .5;
  return win;
}
function rvGraph(P, R, cur) {
  const win = rvWinLine(P, R), n = win.length - 1, W = 460, H = 100;
  const x = k => 24 + k * (W - 32) / Math.max(1, n), y = v => 6 + (1 - v) * (H - 22);
  const pts = win.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return `<svg class="rvgraph" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(P.names[0])}'s chance of winning through the game">
    <text x="0" y="${y(1) + 3}">100</text><text x="6" y="${y(.5) + 3}">50</text><text x="12" y="${y(0) + 3}">0</text>
    <line class="mid" x1="${x(0)}" x2="${x(n)}" y1="${y(.5)}" y2="${y(.5)}"/>
    <polygon class="area" points="${x(0)},${y(0)} ${pts} ${x(n)},${y(0)}"/><polyline class="ln" points="${pts}"/>
    <line class="cur" x1="${x(cur + 1)}" x2="${x(cur + 1)}" y1="${y(1)}" y2="${y(0)}"/>
    ${P.moves.map((e, k) => { const g = rvGrade(R.turns[k]); return `<circle class="g-${g ? g[1] : "opt"}" data-rt="${k}" cx="${x(k + 1)}" cy="${y(win[k + 1])}" r="${k === cur ? 5.5 : g && g[1] !== "opt" ? 4 : 2.6}"/>`; }).join("")}
  </svg>`;
}
// our engine's quick check of one turn: the top plays by points plus leave, straight away
function rvQuick(g, P, k) {
  const e = P.moves[k], key = g.id + ":" + k;
  if (RVS.quick[key] || e.rack.length < 1 || e.rack.length > 7) return RVS.quick[key];
  RVS.quick[key] = { busy: true };
  ENG.call({ type: "moves", board: e.before, rack: e.rack, limit: 40, find: e.k === "play" ? { tiles: e.t } : e.k === "swap" ? { exch: e.x } : { pass: true } })
    .then(res => { RVS.quick[key] = res; if (RVS.id === g.id && RVS.turn === k) rvRedraw(); })
    .catch(err => { RVS.quick[key] = { error: err.message }; });
  return RVS.quick[key];
}
// a play as a key that's the same whichever way it's written ("1G .OULT" from Macondo, "1G POULT" from our engine)
const rvKey = (mv, before) => {
  const t = rvMoveTiles(mv, before);
  if (t) return [...t].map(([i, x]) => i + x.ch + (x.b ? "b" : "")).sort().join();
  const s = String(mv).replace(/[()]/g, "").trim().toUpperCase(), x = s.match(/^(?:EXCH(?:ANGE)?\s+|-)([A-Z?]+)$/);
  return x ? "swap " + [...x[1]].sort().join("") : "pass";
};
const RV_PAGE = 5;
// the turn in a sentence: what was played and kept, what was better and kept, and what it cost
function rvSay(P, e, t, quick) {
  const who = /^you$/i.test(P.names[e.p]) ? "You" : esc(P.names[e.p]), n = v => `<b class="rvn">${v}</b>`;
  const played = e.k === "play" ? `${rvWord(e.at + " " + e.raw, e.before)} for ${n(e.s)}` : e.k === "swap" ? `a swap of <b class="rvw">${esc(sortRack(e.x))}</b>` : e.n ? `a swap of ${e.n} tiles (which ones isn't known, so it's checked as a pass)` : "a pass";
  const verb = e.k === "play" ? "played" : "made";
  if (t) {
    const leaveOf = mv => t.tops.find(p => rvKey(p[0], e.before) === rvKey(mv, e.before))?.[2];
    const lp = leaveOf(t.played), lb = leaveOf(t.best), keep = l => l ? `, keeping <b class="rvw">${esc(l)}</b>` : "";
    if (!t.size) return `${who} ${verb} ${played}${keep(lp)}. <span class="rvok">That was the best play.</span>`;
    const g = rvGrade(t)[1], endgame = t.phase === "ENDGAME" || t.loss == null;
    const cost = endgame ? (t.spread != null ? `<b class="rvlost g-${g}">${t.spread} point${t.spread === 1 ? "" : "s"}</b> in the endgame` : `points in the endgame`) : `<b class="rvlost g-${g}">${pct(t.loss)}</b> of the chance of winning`;
    return `${who} ${verb} ${played}${keep(lp)}. Better was ${rvWord(t.best, e.before)} for ${n(t.bs)}${keep(lb)}${t.ps > t.bs ? ` (${n(t.ps - t.bs)} fewer points now, but a better rack)` : ""}. It cost ${cost}.`;
  }
  const best = quick?.moves?.[0];
  if (!best) return "";
  if (quick.found?.rank === 1) return `${who} ${verb} ${played}. <span class="rvok">That's our engine's top play.</span>`;
  const bmv = best.tiles.length ? `${mvAt(best)} ${best.word}` : mvWord(best);
  return `${who} ${verb} ${played}${quick.found ? `, number ${n(quick.found.rank)} of ${quick.total.toLocaleString()}` : ""}. Our engine's best was ${rvWord(bmv, e.before)} for ${n(best.score)}, keeping <b class="rvw">${esc(sortRack(best.leave) || "nothing")}</b>.`;
}
function viewReview(id) {
  const g = gameById(id);
  if (!g) { location.replace("#board"); return; }
  if (!g.gcg) {
    $("#view").innerHTML = `${boardSeg("rv", false)}<div class="card"><h2 class="lbl">${esc(g.names.join(" "))}</h2>
      <p>${g.job ? `Macondo is loading and reviewing this game on the Mac…` : g.err ? `<span class="bad">${esc(g.err)}</span>` : "This Woogles game is fetched by the reviewer on the Mac."}</p>
      <div class="row">${!g.job && rvHelper ? `<button class="btn primary" data-greview="${g.id}">Review on the Mac</button>` : ""}<button class="btn" id="rvDel">Remove</button></div></div>`;
    $("#view").querySelector("[data-greview]")?.addEventListener("click", async () => { await rvStart(g); rvRedraw(); });
    confirmBtn($("#rvDel"), () => { GAMES = GAMES.filter(x => x !== g); gamesSave(); location.hash = "board"; });
    rvWatch(); return;
  }
  const P = gcgParse(g.gcg), R = g.review, n = P.moves.length;
  if (RVS.id !== id) Object.assign(RVS, { id, turn: R ? Math.max(0, R.turns.findIndex(t => t.size)) : 0, best: true, page: 0, pageOf: -1 });
  RVS.turn = Math.min(Math.max(0, RVS.turn), n - 1);
  const k = RVS.turn, e = P.moves[k], t = R?.turns[k], grade = rvGrade(t);
  if (RVS.pageOf !== k) { RVS.page = 0; RVS.pageOf = k; }
  const quick = rvQuick(g, P, k);
  const qBest = quick?.moves?.[0], qBestMv = qBest ? (qBest.tiles.length ? `${mvAt(qBest)} ${qBest.word}` : mvWord(qBest)) : null;
  const bestMv = t ? t.best : qBestMv;
  const showBest = RVS.best && bestMv && (t ? t.size : quick?.found?.rank !== 1);
  const bestTiles = showBest ? rvMoveTiles(bestMv, e.before) : null;
  const news = bestTiles || (e.k === "play" ? new Map(e.t.map(([i, l, b]) => [i, { ch: AZ[l], b: !!b }])) : new Map());
  const before = [0, 1].map(p => { const last = [...P.ev.slice(0, P.ev.indexOf(e))].reverse().find(x => x.p === p); return last ? last.tot : 0; });
  const sumOf = p => R?.sums.find(s => s.who === P.nicks[p]) || R?.sums[p];
  const nextMistake = R ? (() => { for (let j = 1; j <= n; j++) { const q = (k + j) % n; if (R.turns[q]?.size) return q; } return k; })() : k;
  const prevMistake = R ? (() => { for (let j = 1; j <= n; j++) { const q = (k - j + n) % n; if (R.turns[q]?.size) return q; } return k; })() : k;
  // every turn that wasn't the best play, for the list under the graph
  const mistakes = R ? P.moves.map((m, j) => ({ m, j, t: R.turns[j] })).filter(x => x.t?.size) : [];
  // the top plays: Macondo's, looked ahead with their chance of winning, then our engine's ranking for the rest
  const mine = rvKey(e.k === "play" ? e.at + " " + e.raw : e.k === "swap" ? "-" + e.x : "-", e.before);
  const rows = (t ? t.tops.map(p => ({ mv: p[0], s: p[1], lv: p[2], win: p[3] })) : []);
  const seen = new Set(rows.map(r => rvKey(r.mv, e.before)));
  for (const m of quick?.moves || []) { const mv = m.tiles.length ? `${mvAt(m)} ${m.word}` : m.exch !== undefined ? "-" + m.exch : "-", key = rvKey(mv, e.before);
    if (!seen.has(key)) { seen.add(key); rows.push({ mv, s: m.score, lv: sortRack(m.leave), eq: m.eq }); } }
  const pages = Math.max(1, Math.ceil(rows.length / RV_PAGE)); RVS.page = Math.min(RVS.page, pages - 1);
  const shown = rows.slice(RVS.page * RV_PAGE, RVS.page * RV_PAGE + RV_PAGE), engineOnly = shown.every(r => r.win == null);
  const score = p => `<div class="${e.p === p ? "on" : ""} p${p}"><span>${esc(P.names[p])}</span><b>${before[p]}</b></div>`;
  $("#view").innerHTML = `
  <div class="bgrid rvgrid"><div class="gmain">
    <div class="rvbar">${boardBack()}<div class="gscore">${score(0)}<div class="gbag"><b>${t ? t.bag : "–"}</b>in bag</div>${score(1)}</div></div>
    <div id="rvBoard" class="${bestTiles ? "rvbest" : ""}">${boardHTML(strCells(e.before), news, -1, 0, false, bestTiles ? {} : { last: new Set(news.keys()) })}</div>
    <div class="rvstrip">${P.moves.map((m, j) => { const gr = rvGrade(R?.turns[j]), lost = R?.turns[j]?.loss || 0;
      return `<button type="button" data-rn="${j}" class="g-${gr ? gr[1] : "none"}${j === k ? " on" : ""}" title="${esc(P.names[m.p])}, turn ${j + 1}: ${esc(m.k === "play" ? m.w.toUpperCase() : m.k)}"><i style="height:${!gr || gr[1] === "opt" ? 5 : Math.min(34, 9 + lost * 400)}px"></i><span>${esc(P.names[m.p][0] || "")}${j + 1}</span></button>`; }).join("")}</div>
    <div class="rvnav"><button class="btn" data-rn="0" aria-label="First turn">⏮</button><button class="btn" data-rn="${k - 1}" aria-label="Previous turn">←</button><span class="rvturn">Turn ${k + 1} of ${n}</span><button class="btn" data-rn="${k + 1}" aria-label="Next turn">→</button><button class="btn" data-rn="${n - 1}" aria-label="Last turn">⏭</button>
      <span class="rvgap"></span><button type="button" class="rvtoggle ${RVS.best ? "on" : ""}" id="rvBest" ${bestMv ? "" : "disabled"}><i></i>Best play</button>${R && mistakes.length ? `<span class="rvmisnav"><button class="btn" data-rn="${prevMistake}" aria-label="Previous mistake">‹</button><button class="btn primary" data-rn="${nextMistake}">Next mistake</button></span>` : ""}</div>
  </div>
  <div class="bside">
    <div class="card">
      <div class="rvhead"><h2 class="lbl">${R ? "Game review" : "Quick check"}</h2><span class="small">${R ? `Macondo · ${new Date(R.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : srcName[g.src] || ""}</span></div>
      ${R ? `<div class="rvsums">${[0, 1].map(p => { const s = sumOf(p); return s ? `<div><span class="rvav">${esc(P.names[p][0] || "?")}</span><span><b>${s.best}/${s.turns}</b>best</span><span><b>${s.mi.toFixed(1)}</b>mistakes</span><span><b>${s.elo}</b>rating</span></div>` : ""; }).join("")}</div>
        <p class="lbl rvsub2">${whose(P.names[0])} chance of winning<span class="small">tap a dot</span></p>${rvGraph(P, R, k)}
        ${mistakes.length ? `<details class="rvmis" ${RVS.misOpen ? "open" : ""}><summary class="lbl">Mistakes <span class="small">${mistakes.length} · tap one to go to it</span></summary>
          ${mistakes.map(({ m, j, t }) => `<button type="button" data-rt="${j}" class="g-${rvGrade(t)[1]}${j === k ? " on" : ""}"><span class="rvav">${esc(P.names[m.p][0] || "?")}</span><span class="rvmt">${j + 1}</span>
            <span class="rvmw">${m.k === "play" ? `<b class="rvw">${esc(m.w.toUpperCase())}</b>` : m.k === "swap" || m.n ? "swap" : "pass"} → ${rvWord(t.best, m.before)}</span><span class="rvml">−${pct(t.loss)}</span></button>`).join("")}</details>` : ""}`
      : `<p class="small" style="margin:0 0 10px">Our engine's top plays for each turn, by points and the tiles kept. A full review from Macondo adds win chances, a look ahead and the endgame solved exactly.</p>
        ${g.job ? `<div class="rvprog"><span class="simbar"><i style="width:${g.job.total ? (g.job.done / g.job.total * 100).toFixed(0) : 2}%"></i></span><span class="small">${g.job.total ? `Reviewing · turn ${g.job.done} of ${g.job.total}` : "Starting the review"}</span></div>`
        : rvHelper ? `<button class="btn primary" data-greview="${g.id}">Full review on the Mac</button>` : `<p class="small">${rvHelper === false ? "The reviewer isn't running on this device. On the Mac, run <code>reviewer/install.sh</code> once." : "Looking for the Mac…"}</p>`}
        ${g.err ? `<p class="small bad">${esc(g.err)}</p>` : ""}`}
    </div>
    <div class="card rvturncard">
      <div class="rvhead"><h2 class="lbl">Turn ${k + 1} · ${esc(P.names[e.p])}</h2>${grade ? `<span class="rvgrade g-${grade[1]}">${grade[0]}</span>` : quick?.found?.rank === 1 ? `<span class="rvgrade g-opt">Engine's top play</span>` : ""}</div>
      ${rvTiles(e.rack)}
      <p class="rvsay">${rvSay(P, e, t, quick) || (quick?.error ? esc(quick.error) : "Thinking…")}</p>
      ${t && (t.missed || t.blown || t.bingo || t.phony) ? `<p class="small" style="margin:6px 0 0">${[t.phony && "That word isn't in CSW24.", t.missed && "A phony from the other player went unchallenged.", t.blown && "This turned a winning endgame into a loss or a tie.", t.bingo && "There was a bingo."].filter(Boolean).join(" ")}</p>` : ""}
      ${rows.length ? `<div class="rvtophd"><h2 class="lbl">Top plays <span class="small">${engineOnly ? "points + leave" : "chance of winning"}</span></h2>
        <span class="rvpager"><button type="button" class="btn sm" data-rp="-1" ${RVS.page ? "" : "disabled"} aria-label="Better plays">‹</button><span class="small">${RVS.page * RV_PAGE + 1}–${Math.min(rows.length, RVS.page * RV_PAGE + RV_PAGE)}/${rows.length}</span><button type="button" class="btn sm" data-rp="1" ${RVS.page < pages - 1 ? "" : "disabled"} aria-label="More plays">›</button></span></div>
      <div class="rvtops">${shown.map((r, j) => { const i = RVS.page * RV_PAGE + j, yours = rvKey(r.mv, e.before) === mine;
        return `<div class="${yours ? "mine" : ""}"><span class="n">${i + 1}</span><span>${rvWord(r.mv, e.before)} <span class="rvat">${esc(rvAt(r.mv))}</span>${i === 0 ? `<span class="rvtag best">best</span>` : yours ? `<span class="rvtag">yours</span>` : ""}</span><span class="lv">${esc(r.lv || "–")}</span><span class="s">${r.s}</span>${r.win != null ? `<span class="wb"><i><b style="width:${(r.win * 100).toFixed(0)}%"></b></i>${pct(r.win)}</span>` : `<span class="s">${r.eq != null ? r.eq.toFixed(1) : ""}</span>`}</div>`; }).join("")}</div>
      ${shown.some(r => r.win == null) && t ? `<p class="small" style="margin:6px 0 0">Past Macondo's top ${t.tops.length}, the order is our engine's: points plus the tiles kept, without the look ahead.</p>` : ""}` : ""}
      ${t?.phase === "ENDGAME" && t.final != null ? `<p class="small" style="margin:8px 0 0">The endgame, solved exactly: the best line ends ${t.final > 0 ? "ahead by " + t.final : t.final < 0 ? "behind by " + -t.final : "level"}.</p>` : ""}
      <div class="row" style="margin-top:10px"><button class="btn sm" id="rvAna">Open in Analyse</button></div>
    </div>
    <div class="card"><div class="row"><span class="small" style="margin-right:auto">${srcName[g.src] || ""} · ${new Date(g.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
      ${R && rvHelper ? `<button class="btn sm" data-greview="${g.id}">Review again</button>` : ""}<button class="btn sm" id="rvEdit">Change game</button><button class="btn sm" id="rvGcg">Save .gcg</button><button class="btn sm" id="rvDel">Remove game</button></div></div>
  </div></div>`;
  const go = j => { RVS.turn = Math.min(n - 1, Math.max(0, j)); const y = scrollY; viewReview(id); scrollTo(0, y); };
  $("#view").querySelectorAll("[data-rn]").forEach(b => b.onclick = () => go(+b.dataset.rn));
  $("#view").querySelectorAll("[data-rt]").forEach(b => b.addEventListener("click", () => go(+b.dataset.rt)));
  $("#view").querySelectorAll("[data-rp]").forEach(b => b.onclick = () => { RVS.page += +b.dataset.rp; go(k); });
  $("#rvBest").onclick = () => { RVS.best = !RVS.best; go(k); };
  $("#view").querySelector(".rvmis")?.addEventListener("toggle", ev => RVS.misOpen = ev.target.open);
  $("#rvAna").onclick = () => anaOpen(e.before, e.rack);
  $("#view").querySelectorAll("[data-greview]").forEach(b => b.onclick = async () => { await rvStart(g); rvRedraw(); });
  // changing a game that's halfway through being changed drops those changes, so that asks twice
  if (TY?.edit && TY.edit !== g.id) confirmBtn($("#rvEdit"), () => tyEditGame(g)); else $("#rvEdit").onclick = () => tyEditGame(g);
  $("#rvGcg").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([g.gcg], { type: "text/plain" })); a.download = `${g.names.join("-v-").replace(/[^\w-]+/g, "_")}.gcg`; a.click(); };
  confirmBtn($("#rvDel"), () => { GAMES = GAMES.filter(x => x !== g); gamesSave(); location.hash = "board"; });
  document.onkeydown = ev => { if (ev.target.matches?.("input, textarea")) return; if (ev.key === "ArrowLeft") go(k - 1); else if (ev.key === "ArrowRight") go(k + 1); else return; ev.preventDefault(); };
  if (rvHelper === null) rvCheck().then(rvRedraw);
  rvWatch();
}

// ---- typing in a real game: put each play on the board (tap a square, type the letters), the score is worked out.
// The same screen edits a saved game: tap a turn to change it; the turns after it are set aside and go back on after.
let TY = null;
const tyFresh = () => ({ names: ["You", "Opponent"], log: [], board: ".".repeat(225), scores: [0, 0], turn: 0, rack: "", pend: new Map(), cur: -1, dir: 0, swap: "", time: "", blank: false, later: [], fixing: false, edit: null, msg: "" });
const tyGet = () => {
  if (TY) return TY;
  const s = store.get("typed", null);
  TY = { ...tyFresh(), ...(s || {}), pend: new Map() };
  if (TY.fixing && TY.later.length) tyLoad(TY, TY.later[0]); else TY.fixing = false;
  return TY;
};
const tySave = () => store.set("typed", { names: TY.names, log: TY.log, board: TY.board, scores: TY.scores, turn: TY.turn, later: TY.later, fixing: TY.fixing, edit: TY.edit });
// turns that pass the move to the other player (a time penalty or the end-of-game sums don't)
const tyTurnKinds = ["play", "off", "swap", "pass"];
// tiles the rack is missing for a play or a swap ("" when it has them all, or no rack was typed)
const tyMissing = (rack, need) => {
  if (!rack) return "";
  const left = [...rack], miss = [];
  for (const c of need) { const j = left.indexOf(c); if (j < 0) miss.push(c === "?" ? "a blank" : c); else left.splice(j, 1); }
  return miss.length ? `The rack has no ${miss.join(", ")}. Put every tile played or swapped in the rack, or leave it empty.` : "";
};
// put one turn on: plays are scored against the board as it is now; false if a play no longer fits
function tyApply(T, e) {
  if (e.k === "play" || e.k === "off") {
    if (e.t.some(([i]) => T.board[i] !== ".")) return false;
    const r = scorePlay(strCells(T.board), new Map(e.t.map(([i, l, b]) => [i, { ch: AZ[l], b: !!b }])));
    if (!r || r.error) return false;
    const w0 = r.words[0];
    Object.assign(e, { w: w0.parts.map(x => x.b ? x.ch.toLowerCase() : x.ch).join(""), at: bAt(w0.start, w0.dir), s: r.total });
    e.before = { board: T.board, rack: e.before?.rack || "", bag: "" };
    // challenged off: the tiles come back off and the score with them, so the board and total stay as they were
    if (e.k === "play") { T.board = putPlay(T.board, { tiles: e.t }); T.scores[e.p] += e.s; }
  } else {
    e.before = { board: T.board, rack: e.before?.rack || "", bag: "" };
    if (!tyTurnKinds.includes(e.k)) T.scores[e.p] += e.s;
  }
  e.tot = T.scores[e.p];
  if (tyTurnKinds.includes(e.k)) T.turn = 1 - e.p;
  T.log.push(e);
  return true;
}
// start the board again and put these turns on; the first that doesn't fit, and the rest, are set aside
function tyRebuild(T, entries) {
  Object.assign(T, { board: ".".repeat(225), scores: [0, 0], turn: 0, log: [] });
  const k = entries.findIndex(e => !tyApply(T, e));
  if (k >= 0) { T.later = [...entries.slice(k), ...T.later]; T.fixing = true; tyLoad(T, T.later[0]); }
}
// a turn's details into the boxes, to change it
function tyLoad(T, e) {
  Object.assign(T, { turn: e.p, rack: e.before?.rack || "", pend: new Map(), swap: "", time: "", cur: -1, blank: false, msg: "" });
  if (e.k === "play" || e.k === "off") T.pend = new Map(e.t.map(([i, l, b]) => [i, { ch: AZ[l], b: !!b }]));
  else if (e.k === "swap") T.swap = e.n ? String(e.n) : e.x;
  else if (e.k === "time") T.time = String(-e.s);
}
// the set-aside turns back on, until one no longer fits
function tyPutBack(T) {
  T.fixing = false;
  while (T.later.length) {
    const e = T.later[0];
    if (!tyApply(T, e)) { T.fixing = true; tyLoad(T, e); T.msg = `Turn ${T.log.length + 1} doesn't fit on the board any more. Change it and add it, and the rest go back on.`; return; }
    T.later.shift();
  }
}
// a finished turn: added in place of the one being changed, then the set-aside turns go back on
function tyPush(T, e) {
  // a turn replaces the turn being changed, and a time penalty a time penalty; anything else goes in before it
  const old = T.fixing && tyTurnKinds.includes(e.k) === tyTurnKinds.includes(T.later[0].k) ? T.later.shift() : null;
  if (old?.k === "off" && e.k === "play") e.k = "off";
  if (!tyApply(T, e)) { T.msg = "That play doesn't fit on the board."; if (old) T.later.unshift(old); return; }
  Object.assign(T, { rack: "", swap: "", time: "", pend: new Map(), cur: -1, blank: false, msg: "" });
  if (T.later.length) tyPutBack(T);
}
const tyDesc = e => e.k === "play" || e.k === "off" ? e.w.toUpperCase() : e.k === "swap" ? "a swap" : e.k === "pass" ? "a pass" : e.k === "time" ? "a time penalty" : "the end";
// a saved game, as turns to type over
function tyFromGame(g) {
  const P = gcgParse(g.gcg), T = { ...tyFresh(), names: [...P.names], edit: g.id }, out = [];
  // a rack that's only the tiles played (or swapped) was a guess, not known: leave it empty
  const known = (rack, used) => !rack || rack === "?" || sortRack(rack) === sortRack(used) ? "" : rack;
  for (const e of P.ev) {
    const b = r => ({ before: { rack: r } });
    if (e.k === "play") out.push({ p: e.p, k: e.off ? "off" : "play", t: e.t, ...b(known(e.rack, e.t.map(t => t[2] ? "?" : AZ[t[1]]).join(""))) });
    else if (e.k === "swap") out.push({ p: e.p, k: "swap", x: e.x, ...b(known(e.rack, e.x)) });
    else if (e.k === "pass") out.push(e.n ? { p: e.p, k: "swap", x: "", n: e.n } : { p: e.p, k: "pass", ...b(known(e.rack, "")) });
    else if (e.k === "time" || e.k === "bonus") out.push({ p: e.p, k: e.k, s: e.s });
    else if (e.k === "end") out.push({ p: e.p, k: e.s < 0 ? "left" : "out", x: e.x, s: e.s });
  }
  tyRebuild(T, out);
  return T;
}
// open a saved game to change it; a game being typed in is kept aside until the change is saved or dropped
function tyEditGame(g) {
  const cur = tyGet();
  if (!cur.edit && (cur.log.length || cur.later.length)) store.set("typedAside", store.get("typed", null));
  TY = tyFromGame(g); tySave(); location.hash = "board/type";
}
const tyEndEdit = () => { TY = null; store.set("typed", store.get("typedAside", null)); store.set("typedAside", null); };
function viewType() {
  const T = tyGet(), r = T.pend.size ? scorePlay(strCells(T.board), T.pend) : null;
  const g = { names: T.names, mode: "typed", log: T.log };
  const last = T.log[T.log.length - 1], held = T.fixing ? T.later[0] : null, editing = !!T.edit;
  const aside = T.later.length ? `<div class="tyaside">${held
    ? `<p class="small" style="margin:0 0 8px"><b>Changing turn ${T.log.length + 1}</b>, ${esc(T.names[held.p])}'s ${esc(tyDesc(held))}. Change it below and add it${T.later.length > 1 ? `; the ${T.later.length - 1} turn${T.later.length > 2 ? "s" : ""} after it go back on` : ""}.</p>
      <div class="row"><button class="btn sm" id="tyRemove">Remove this turn</button><button class="btn sm" id="tyInsert">Add a missed turn before it</button><button class="btn sm" id="tyKeep">Leave it as it was</button></div>`
    : `<p class="small" style="margin:0 0 8px">${T.later.length} later turn${T.later.length === 1 ? " is" : "s are"} set aside. Add the missed turn${T.log.length ? "" : "s"}, then put them back.</p>
      <div class="row"><button class="btn sm primary" id="tyBack">Put the ${T.later.length} back</button></div>`}</div>` : "";
  $("#view").innerHTML = `${boardSeg("type")}
  <div class="bgrid rvgrid"><div class="gmain">
    <div class="gscore">${[0, 1].map(p => `<div class="${T.turn === p ? "on" : ""} p${p}"><span>${esc(T.names[p])}</span><b>${T.scores[p]}</b></div>`).join(`<div class="gbag"><b>${T.log.length}</b>turns</div>`)}</div>
    <div id="tyBoard">${boardHTML(strCells(T.board), T.pend, T.cur, T.dir, false, { pend: true })}</div>
  </div>
  <div class="bside">
    <div class="card"><h2 class="lbl">${editing ? "Change a game" : "Type in a game"}</h2>
      <div class="row"><input class="arack gname" id="tyN0" value="${esc(T.names[0])}" maxlength="20" aria-label="First player"><input class="arack gname" id="tyN1" value="${esc(T.names[1])}" maxlength="20" aria-label="Second player"></div>
      <p class="small" style="margin:8px 0 0">For each turn: tap where the word starts, type it (letters already on the board are skipped; Space turns the arrow). For a blank, press Blank or type ? before its letter. The score is worked out for you. Tap a turn in the list to change it.</p></div>
    <div class="card"><h2 class="lbl">${whose(T.names[T.turn])} turn</h2>
      <div class="row"><input class="arack" id="tyRack" value="${esc(T.rack)}" maxlength="7" placeholder="Rack, if you know it" autocapitalize="characters" autocomplete="off" spellcheck="false"></div>
      <p class="small" style="margin:6px 0 10px">The whole rack, with the tiles played too (? for a blank). It makes the review useful: Macondo compares the play with everything that rack could have done. Leave it empty for the other player if you don't know it.</p>
      ${r?.error ? `<p class="small">${r.error}</p>` : r ? workHTML(r, true) : ""}
      ${T.msg ? `<p class="small bad">${esc(T.msg)}</p>` : ""}
      <div class="row" style="margin-top:10px"><button class="btn primary" id="tyAdd" ${r && !r.error ? "" : "disabled"}>Add play${r && !r.error ? " " + r.total : ""}</button><button class="btn ${T.blank ? "on" : ""}" id="tyBlank" aria-pressed="${T.blank}" title="The next letter is a blank (or type ? first)">Blank</button><button class="btn" id="tyPass">Pass</button></div>
      <div class="row" style="margin-top:8px"><input class="arack" id="tySwap" value="${esc(T.swap)}" maxlength="7" placeholder="Tiles, or 1–7" style="width:8em" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="Tiles swapped, or how many if you don't know them"><button class="btn" id="tySwapGo">Swap</button></div>
      <p class="small" style="margin:6px 0 0">For a swap, type the tiles, or just how many if you don't know them.</p></div>
    <div class="card"><h2 class="lbl">Plays</h2>${aside}<div id="tyLog" class="${T.log.length ? "tylog" : ""}">${logHTML(g)}</div>
      <div class="row" style="margin-top:10px"><button class="btn sm" id="tyUndo" ${T.log.length ? "" : "disabled"}>Undo last</button><button class="btn sm" id="tyOff" ${last?.k === "play" ? "" : "disabled"} title="The last play was a phony and came off the board">Challenged off</button></div>
      <div class="row tytime" style="margin-top:8px"><span class="small">Time penalty</span><input class="arack" id="tyTime" value="${esc(T.time)}" inputmode="numeric" maxlength="3" placeholder="Points" style="width:5em" aria-label="Time penalty points">${[0, 1].map(p => `<button class="btn sm" data-tytime="${p}">${esc(T.names[p])}</button>`).join("")}</div>
      <div class="row" style="margin-top:10px">${editing ? `<button class="btn sm" id="tyCancel">Drop the changes</button>` : `<button class="btn sm" id="tyClear" ${T.log.length ? "" : "disabled"}>Start again</button>`}<span style="flex:1"></span><button class="btn sm primary" id="tyDone" ${T.log.length && !T.later.length ? "" : "disabled"}>${editing ? "Save changes" : "Finish and save"}</button></div>
      ${editing ? `<p class="small" style="margin:6px 0 0">Saving clears the game's review, so run it again after.</p>` : ""}</div>
  </div></div>${bLookSheet()}`;
  const redraw = () => { tySave(); const y = scrollY; viewType(); scrollTo(0, y); };
  bLookWire(redraw);
  $("#tyN0").onchange = $("#tyN1").onchange = () => { T.names = [$("#tyN0").value.trim() || "Player 1", $("#tyN1").value.trim() || "Player 2"]; redraw(); };
  const clean = el => { const v = el.value.toUpperCase().replace(/[^A-Z?]/g, "").slice(0, 7); if (el.value !== v) el.value = v; return v; };
  $("#tyRack").oninput = () => { T.rack = clean($("#tyRack")); };
  // letters, or one number for a swap of tiles nobody saw
  $("#tySwap").oninput = () => { const el = $("#tySwap"), d = el.value.match(/[1-7]/); if (/^\s*\d/.test(el.value)) { el.value = d ? d[0] : ""; T.swap = el.value; } else T.swap = clean(el); };
  $("#tyTime").oninput = () => { const el = $("#tyTime"); el.value = el.value.replace(/\D/g, ""); T.time = el.value; };
  const push = e => { tyPush(T, e); redraw(); };
  $("#tyAdd").onclick = () => {
    const r = scorePlay(strCells(T.board), T.pend); if (!r || r.error) return;
    const tiles = [...T.pend].sort((a, b) => a[0] - b[0]).map(([i, t]) => [i, t.ch.charCodeAt(0) - 65, t.b ? 1 : 0]);
    const bad = tyMissing(T.rack, tiles.map(t => t[2] ? "?" : AZ[t[1]]));
    if (bad) { T.msg = bad; return redraw(); }
    push({ p: T.turn, k: "play", t: tiles, before: { rack: T.rack } });
  };
  $("#tyBlank").onclick = () => { T.blank = !T.blank; redraw(); if (coarse.matches && T.cur >= 0) bkInput().focus({ preventScroll: true }); };
  $("#tyPass").onclick = () => push({ p: T.turn, k: "pass", before: { rack: T.rack } });
  $("#tySwapGo").onclick = () => {
    if (!T.swap) return;
    if (/^\d$/.test(T.swap)) return push({ p: T.turn, k: "swap", x: "", n: +T.swap });
    const bad = tyMissing(T.rack, [...T.swap]); if (bad) { T.msg = bad; return redraw(); }
    push({ p: T.turn, k: "swap", x: T.swap, before: { rack: T.rack } });
  };
  $("#view").querySelectorAll("[data-tytime]").forEach(b => b.onclick = () => { const n = +T.time; if (n > 0) push({ p: +b.dataset.tytime, k: "time", s: -n }); });
  // the last play was a phony and came off: no score, the tiles back, and the turn lost
  $("#tyOff").onclick = () => { const e = T.log[T.log.length - 1]; if (e?.k !== "play") return; e.k = "off"; T.scores[e.p] -= e.s; e.tot = T.scores[e.p]; T.board = e.before.board; redraw(); };
  $("#tyUndo").onclick = () => {
    if (!T.log.length) return;
    const later = T.later, fix = T.fixing; T.later = [];
    tyRebuild(T, T.log.slice(0, -1)); T.later = later; T.fixing = fix && later.length > 0;
    if (T.fixing) tyLoad(T, later[0]); else Object.assign(T, { rack: "", pend: new Map(), swap: "", time: "", msg: "" });
    redraw();
  };
  // tap a turn to change it: it and the turns after are set aside, and it goes in the boxes
  $("#view").querySelectorAll("#tyLog .glog > div").forEach((row, n) => row.onclick = () => {
    if (!tyTurnKinds.includes(T.log[n].k) && T.log[n].k !== "time") return;
    const rest = [...T.log.slice(n), ...T.later]; T.later = [];
    tyRebuild(T, T.log.slice(0, n)); T.later = rest; T.fixing = true; tyLoad(T, rest[0]); redraw();
  });
  if ($("#tyRemove")) {
    $("#tyRemove").onclick = () => { T.later.shift(); Object.assign(T, { pend: new Map(), rack: "", swap: "", time: "" }); tyPutBack(T); redraw(); };
    $("#tyInsert").onclick = () => { T.fixing = false; Object.assign(T, { pend: new Map(), rack: "", swap: "", time: "", msg: "", turn: 1 - T.later[0].p }); redraw(); };
    $("#tyKeep").onclick = () => { Object.assign(T, { pend: new Map(), rack: "", swap: "", time: "", msg: "" }); tyPutBack(T); redraw(); };
  }
  if ($("#tyBack")) $("#tyBack").onclick = () => { Object.assign(T, { pend: new Map(), rack: "", swap: "", time: "", msg: "" }); tyPutBack(T); redraw(); };
  if (editing) $("#tyCancel").onclick = () => { const id = T.edit; tyEndEdit(); location.hash = gameById(id) ? "board/rv-" + id : "board"; };
  else confirmBtn($("#tyClear"), () => { TY = null; store.set("typed", null); viewType(); });
  $("#tyDone").onclick = () => {
    if (T.later.length) return;
    const gcg = gcgFromLog(T.names, T.log), old = editing && gameById(T.edit);
    if (old) {
      const P = gcgParse(gcg);
      Object.assign(old, { gcg, names: P.names, scores: P.scores, review: null, job: null, err: "", edited: Date.now() });
      delete old.woog; RVS.quick = {}; RVS.id = ""; gamesSave(); tyEndEdit(); location.hash = "board/rv-" + old.id; return;
    }
    const gm = gameAdd("typed", gcg); TY = null; store.set("typed", null); location.hash = "board/rv-" + gm.id;
  };
  $("#tyBoard").addEventListener("click", ev => {
    const sq = ev.target.closest(".sq"); if (!sq) return;
    const i = +sq.dataset.i;
    if (T.pend.has(i)) T.pend.delete(i); else if (i === T.cur) T.dir = 1 - T.dir; else T.cur = i;
    redraw(); if (coarse.matches) bkInput().focus({ preventScroll: true });
  });
  boardKeys(k => {
    const step = T.dir ? 15 : 1, inLine = (a, b) => b >= 0 && b < 225 && (T.dir || (a / 15 | 0) === (b / 15 | 0));
    const free = i => T.board[i] === "." && !T.pend.has(i);
    if (k === "?") { T.blank = !T.blank; redraw(); return; }
    if (cursorKey(T, k)) { redraw(); return; }
    if (k === "Enter") { $("#tyAdd").click(); return; }
    if (k === "Escape") { T.pend = new Map(); T.blank = false; redraw(); return; }
    if (k === "Backspace") { const last = [...T.pend.keys()].pop(); if (last !== undefined) { T.pend.delete(last); T.cur = last; } redraw(); return; }
    if (!/^[a-z]$/i.test(k) || T.cur < 0) return false;
    let at = T.cur; while (inLine(T.cur, at) && !free(at)) at += step;
    if (!inLine(T.cur, at)) return;
    T.pend.set(at, { ch: k.toUpperCase(), b: T.blank }); T.blank = false;
    let nx = at + step; while (inLine(at, nx) && !free(nx)) nx += step;
    T.cur = inLine(at, nx) ? nx : at;
    redraw();
  });
}
// a finished game from Play goes into Games for a review
function gameFromPlay(G) {
  const gm = gameAdd("app", gcgFromLog(G.names, G.log));
  G.savedAs = gm.id; gSave();
  return gm;
}
