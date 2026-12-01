(() => {
  "use strict";
  const CLUBS = window.CP_CLUBS;
  const PLAYERS = window.CP_PLAYERS;
  const $ = (id) => document.getElementById(id);

  // ---------- Seeded randomness ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const EPOCH = Date.UTC(2026, 0, 1);
  function dayNumber() {
    const d = new Date();
    return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / 86400000) + 1;
  }

  // Fixed shuffle of players so the daily rotation never repeats until the list runs out.
  const dailyOrder = (() => {
    const idx = PLAYERS.map((_, i) => i);
    const r = mulberry32(20260101);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    return idx;
  })();

  // ---------- Puzzle generation ----------
  const sizeFor = (k) => (k <= 4 ? 5 : k <= 7 ? 6 : 7);

  function neighbours(c, n) {
    const r = Math.floor(c / n), col = c % n, out = [];
    if (r > 0) out.push(c - n);
    if (r < n - 1) out.push(c + n);
    if (col > 0) out.push(c - 1);
    if (col < n - 1) out.push(c + 1);
    return out;
  }
  const adjacent = (a, b, n) => {
    const dr = Math.abs(Math.floor(a / n) - Math.floor(b / n));
    const dc = Math.abs((a % n) - (b % n));
    return dr + dc === 1;
  };

  // Random Hamiltonian path through the grid: start with a snake and apply
  // many "backbite" moves, which keep the path valid while scrambling it.
  function hamiltonPath(n, rng) {
    let p = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) p.push(r * n + (r % 2 ? n - 1 - c : c));
    }
    const iterations = n * n * 40;
    for (let it = 0; it < iterations; it++) {
      if (rng() < 0.5) p.reverse();
      const end = p[p.length - 1];
      const nb = neighbours(end, n);
      const pick = nb[Math.floor(rng() * nb.length)];
      if (pick === p[p.length - 2]) continue;
      const i = p.indexOf(pick);
      p = p.slice(0, i + 1).concat(p.slice(i + 1).reverse());
    }
    return p;
  }

  // Spread k clubs along a path of length L: first and last squares are fixed,
  // the rest are evenly spaced with some jitter.
  function placeClubs(L, k, rng) {
    const pos = [0];
    const spacing = (L - 1) / (k - 1);
    for (let i = 1; i < k - 1; i++) {
      const jitter = (rng() - 0.5) * spacing * 0.7;
      let p = Math.round(i * spacing + jitter);
      p = Math.max(pos[i - 1] + 1, Math.min(p, L - 1 - (k - 1 - i)));
      pos.push(p);
    }
    pos.push(L - 1);
    return pos;
  }

  function buildPuzzle(playerIndex, seed) {
    const player = PLAYERS[playerIndex];
    const rng = mulberry32(seed);
    const k = player.clubs.length;
    const n = sizeFor(k);
    const sol = hamiltonPath(n, rng);
    const pos = placeClubs(n * n, k, rng);
    const clubAt = new Array(n * n).fill(null);
    const clubCells = pos.map((p, i) => {
      clubAt[sol[p]] = player.clubs[i];
      return sol[p];
    });
    return { player, playerIndex, n, sol, clubAt, clubCells, seed };
  }

  // ---------- Club badges (logo image, or initials if there is no logo file) ----------
  const SET = window.CP_SETTINGS || { useLogos: false };
  const missingLogo = new Set();

  function badge(key, className) {
    const [name, short, c1, c2] = CLUBS[key];
    const el = document.createElement("span");
    el.className = className;
    el.title = name;
    el.style.setProperty("--c1", c1);
    el.style.setProperty("--c2", c2);
    el.textContent = short;
    if (!SET.useLogos || missingLogo.has(key)) return el;

    const exts = SET.logoExtensions || ["png"];
    const img = new Image();
    img.alt = name;
    img.draggable = false;
    let i = 0;
    img.onload = () => { el.textContent = ""; el.appendChild(img); el.classList.add("has-logo"); };
    img.onerror = () => {
      i++;
      if (i < exts.length) img.src = `${SET.logoFolder}${key}.${exts[i]}`;
      else missingLogo.add(key);
    };
    img.src = `${SET.logoFolder}${key}.${exts[0]}`;
    return el;
  }

  // ---------- Storage (optional; the game works without it) ----------
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
    },
    set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} },
  };

  // ---------- State ----------
  const S = {
    mode: "daily",
    puz: null,
    path: [],
    fouls: 0,
    hints: 0,
    started: 0,
    elapsed: 0,
    done: false,
    revealed: false,
    mystery: store.get("cp-mystery", false),
    lastFoulCell: -1,
  };
  let timerId = 0;

  const board = $("board"), cellsEl = $("cells"), crestsEl = $("crests");
  const line = $("trail-line"), head = $("trail-head"), svg = $("trail");

  const clubsReached = () => S.path.reduce((acc, c) => acc + (S.puz.clubAt[c] ? 1 : 0), 0);
  const fmt = (ms) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  // ---------- Setup ----------
  function start(mode) {
    S.mode = mode;
    let idx, seed;
    if (mode === "daily") {
      const day = dayNumber();
      idx = dailyOrder[((day - 1) % PLAYERS.length + PLAYERS.length) % PLAYERS.length];
      seed = 7919 * day + 13;
    } else {
      idx = Math.floor(Math.random() * PLAYERS.length);
      seed = Math.floor(Math.random() * 2 ** 31);
    }
    S.puz = buildPuzzle(idx, seed);
    S.path = []; S.fouls = 0; S.hints = 0; S.started = 0; S.elapsed = 0;
    S.done = false; S.revealed = false; S.lastFoulCell = -1;
    clearInterval(timerId);
    $("result").hidden = true;
    board.classList.remove("won", "revealed");

    $("mode-daily").setAttribute("aria-selected", String(mode === "daily"));
    $("mode-random").setAttribute("aria-selected", String(mode !== "daily"));
    $("day-no").textContent = `#${dayNumber()}`;

    buildBoard();
    renderPlayer();
    renderClubList();
    render();

    // Restore a finished daily so a refresh shows the result, not a blank board.
    if (mode === "daily") {
      const saved = store.get("cp-daily", null);
      if (saved && saved.day === dayNumber() && Array.isArray(saved.path) && saved.path.length === S.puz.n ** 2 &&
          S.puz.clubAt[saved.path[saved.path.length - 1]] === S.puz.player.clubs[S.puz.player.clubs.length - 1]) {
        S.path = saved.path; S.fouls = saved.fouls; S.hints = saved.hints; S.elapsed = saved.elapsed;
        S.done = true; S.revealed = !!saved.revealed;
        board.classList.add(S.revealed ? "revealed" : "won");
        render();
        renderPlayer();
      }
    }
  }

  function buildBoard() {
    const { n, clubAt } = S.puz;
    board.style.setProperty("--n", n);
    svg.setAttribute("viewBox", `0 0 ${n} ${n}`);
    cellsEl.innerHTML = "";
    crestsEl.innerHTML = "";
    for (let i = 0; i < n * n; i++) {
      const cell = document.createElement("div");
      cell.className = "cell" + ((i % n) % 2 ? " stripe" : "");
      cellsEl.appendChild(cell);
      const key = clubAt[i];
      if (key) {
        const crest = badge(key, "crest");
        crest.dataset.cell = i;
        crest.style.gridRow = Math.floor(i / n) + 1;
        crest.style.gridColumn = (i % n) + 1;
        crest.style.setProperty("--i", S.puz.clubCells.indexOf(i));
        crestsEl.appendChild(crest);
      }
    }
  }

  function renderPlayer() {
    const p = S.puz.player;
    const hide = S.mystery && !S.done;
    const nameEl = $("player-name");
    nameEl.textContent = hide ? "Mystery player" : p.name;
    nameEl.classList.toggle("hidden-name", hide);
    $("player-eyebrow").textContent = S.mode === "daily" ? `Daily #${dayNumber()}` : "Practice";
    $("player-nat").textContent = p.nat;
    $("player-pos").textContent = p.pos;
    $("player-count").textContent = `${p.clubs.length} spells`;
    $("mystery").checked = S.mystery;
  }

  function renderClubList() {
    const counts = {};
    S.puz.player.clubs.forEach((k) => (counts[k] = (counts[k] || 0) + 1));
    const keys = Object.keys(counts).sort((a, b) => CLUBS[a][0].localeCompare(CLUBS[b][0]));
    $("club-list").replaceChildren(...keys.map((k) => listRow(k, counts[k] > 1 ? `×${counts[k]}` : "")));
  }

  function listRow(key, extra) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = CLUBS[key][0];
    li.append(badge(key, "mini"), label);
    if (extra) {
      const t = document.createElement("span");
      t.className = "times";
      t.textContent = extra;
      li.append(t);
    }
    return li;
  }

  function render() {
    const { n, clubAt, player } = S.puz;
    const on = new Set(S.path);
    [...cellsEl.children].forEach((el, i) => el.classList.toggle("on", on.has(i)));
    [...crestsEl.children].forEach((el) => el.classList.toggle("done", on.has(+el.dataset.cell)));

    line.setAttribute("points", S.path.map((c) => `${(c % n) + 0.5},${Math.floor(c / n) + 0.5}`).join(" "));
    if (S.path.length) {
      const last = S.path[S.path.length - 1];
      head.setAttribute("cx", (last % n) + 0.5);
      head.setAttribute("cy", Math.floor(last / n) + 0.5);
      head.style.display = "";
    } else head.style.display = "none";

    $("progress").textContent = `${S.path.filter((c) => clubAt[c]).length}/${player.clubs.length}`;
    $("fouls").textContent = S.fouls;
    $("hints").textContent = S.hints;
    $("timer").textContent = fmt(S.done ? S.elapsed : S.started ? Date.now() - S.started : 0);
    $("btn-undo").disabled = S.done || !S.path.length;
    $("btn-clear").disabled = S.done || !S.path.length;
    $("btn-hint").disabled = S.done;
    $("btn-reveal").disabled = S.done;
  }

  // ---------- Feedback ----------
  let toastTimer = 0;
  function toast(msg, bad) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.toggle("bad", !!bad);
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
  }
  function bump(id) {
    const el = $(id);
    el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
  }
  function foul(cell, msg) {
    if (S.lastFoulCell === cell) return;
    S.lastFoulCell = cell;
    S.fouls++;
    bump("fouls");
    const crest = crestsEl.querySelector(`[data-cell="${cell}"]`);
    if (crest) { crest.classList.remove("wrong"); void crest.offsetWidth; crest.classList.add("wrong"); }
    toast(msg, true);
    render();
  }

  // ---------- Moves ----------
  function startTimer() {
    if (S.started) return;
    S.started = Date.now();
    timerId = setInterval(() => { if (!S.done) $("timer").textContent = fmt(Date.now() - S.started); }, 250);
  }

  // Returns true if the line ends on `cell` afterwards.
  function tryEnter(cell) {
    if (S.done) return false;
    const { n, clubAt, player } = S.puz;
    const path = S.path;

    if (!path.length) {
      if (!clubAt[cell]) { toast("Start on the club where his career began."); return false; }
      if (clubAt[cell] !== player.clubs[0]) { foul(cell, "That's not where his career began."); return false; }
      path.push(cell); S.lastFoulCell = -1; startTimer(); render();
      return true;
    }

    const last = path[path.length - 1];
    if (cell === last) return true;
    const at = path.indexOf(cell);
    if (at >= 0) { path.length = at + 1; S.lastFoulCell = -1; render(); return true; }
    if (!adjacent(last, cell, n)) return false;

    // The last club is the finish: the line can't carry on past it.
    const k = player.clubs.length;
    if (clubsReached() === k) {
      toast(`${CLUBS[player.clubs[k - 1]][0]} is the last club, so the line must finish there. Go back and fill the empty squares first.`, true);
      return false;
    }

    if (clubAt[cell]) {
      const expected = player.clubs[clubsReached()];
      if (clubAt[cell] !== expected) {
        foul(cell, `${CLUBS[clubAt[cell]][0]} isn't next in his career.`);
        return false;
      }
    }
    path.push(cell);
    S.lastFoulCell = -1;
    render();
    if (clubsReached() === k) {
      if (path.length === n * n) win();
      else toast(`You've reached the last club, but ${n * n - path.length} squares are still empty. Go back and fill them first.`, true);
    }
    return true;
  }

  // Move the line toward a far-away cell one square at a time (fast drags skip squares).
  function stepToward(target) {
    const n = S.puz.n;
    for (let guard = 0; guard < n * 2; guard++) {
      if (!S.path.length) return;
      const last = S.path[S.path.length - 1];
      if (last === target) return;
      if (S.path.includes(target)) { tryEnter(target); return; }
      const dr = Math.floor(target / n) - Math.floor(last / n);
      const dc = (target % n) - (last % n);
      const vert = dr ? last + Math.sign(dr) * n : null;
      const horiz = dc ? last + Math.sign(dc) : null;
      const order = Math.abs(dr) >= Math.abs(dc) ? [vert, horiz] : [horiz, vert];
      let moved = false;
      for (const c of order) {
        if (c === null || S.path.includes(c)) continue;
        if (tryEnter(c)) { moved = true; break; }
      }
      if (!moved) return;
    }
  }

  function cellFromEvent(e) {
    const r = board.getBoundingClientRect();
    const n = S.puz.n;
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < 0 || y < 0 || x >= 1 || y >= 1) return -1;
    return Math.floor(y * n) * n + Math.floor(x * n);
  }

  let dragging = false;
  board.addEventListener("pointerdown", (e) => {
    if (S.done) return;
    const c = cellFromEvent(e);
    if (c < 0) return;
    e.preventDefault();
    board.setPointerCapture(e.pointerId);
    dragging = true;
    if (!S.path.length || S.path.includes(c) || adjacent(S.path[S.path.length - 1], c, S.puz.n)) tryEnter(c);
    else if (S.puz.clubAt[c] === S.puz.player.clubs[0]) { S.path = []; tryEnter(c); }
  });
  board.addEventListener("pointermove", (e) => {
    if (!dragging || S.done) return;
    const c = cellFromEvent(e);
    if (c < 0) return;
    if (!S.path.length) { tryEnter(c); return; }
    if (c !== S.path[S.path.length - 1]) stepToward(c);
  });
  const endDrag = () => { dragging = false; S.lastFoulCell = -1; };
  board.addEventListener("pointerup", endDrag);
  board.addEventListener("pointercancel", endDrag);

  board.addEventListener("keydown", (e) => {
    if (S.done) return;
    const n = S.puz.n;
    if (e.key === "Backspace") { e.preventDefault(); undo(); return; }
    const dirs = { ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1 };
    if (!(e.key in dirs)) return;
    e.preventDefault();
    if (!S.path.length) { tryEnter(S.puz.clubCells[0]); toast("Started at the first club. Now use the arrows."); return; }
    const last = S.path[S.path.length - 1];
    const next = last + dirs[e.key];
    if (next < 0 || next >= n * n || !adjacent(last, next, n)) return;
    S.lastFoulCell = -1;
    tryEnter(next);
  });

  function undo() {
    if (S.done || !S.path.length) return;
    S.path.pop();
    render();
  }

  function hint() {
    if (S.done) return;
    const reached = clubsReached();
    const { clubCells, sol, player } = S.puz;
    // Highlight the next club's square plus the next few squares of the intended route.
    const target = clubCells[Math.min(reached, clubCells.length - 1)];
    const cells = [target];
    const last = S.path[S.path.length - 1];
    const si = S.path.length ? sol.indexOf(last) : -1;
    if (si >= 0 && S.path.every((c, i) => sol[i] === c)) {
      for (let j = si + 1; j <= Math.min(si + 3, sol.length - 1); j++) cells.push(sol[j]);
    }
    S.hints++;
    bump("hints");
    cells.forEach((c) => {
      const el = cellsEl.children[c];
      el.classList.remove("hint"); void el.offsetWidth; el.classList.add("hint");
    });
    const next = player.clubs[Math.min(reached, player.clubs.length - 1)];
    toast(`Next stop: ${CLUBS[next][0]}`);
    render();
  }

  function reveal() {
    if (S.done) return;
    S.path = S.puz.sol.slice();
    S.revealed = true;
    board.classList.add("revealed");
    finish();
  }

  function win() {
    board.classList.add("won");
    finish();
  }

  function finish() {
    S.done = true;
    S.elapsed = S.started ? Date.now() - S.started : 0;
    clearInterval(timerId);
    render();
    renderPlayer();
    if (S.mode === "daily") {
      store.set("cp-daily", { day: dayNumber(), path: S.path, fouls: S.fouls, hints: S.hints, elapsed: S.elapsed, revealed: S.revealed });
    }
    setTimeout(showResult, S.revealed ? 400 : 900);
  }

  function showResult() {
    const p = S.puz.player;
    $("result-eyebrow").textContent = S.revealed ? "Solution" : S.mode === "daily" ? `Daily #${dayNumber()} complete` : "Full time";
    $("result-title").textContent = p.name;
    $("result-stats").textContent = S.revealed
      ? "Here is one route through his career."
      : `${fmt(S.elapsed)} · ${S.fouls} ${S.fouls === 1 ? "foul" : "fouls"} · ${S.hints} ${S.hints === 1 ? "hint" : "hints"}`;
    $("timeline").replaceChildren(...p.clubs.map((k) => listRow(k, "")));
    $("btn-share").hidden = S.revealed;
    $("result").hidden = false;
    $("btn-close").focus();
  }

  function shareText() {
    const head = S.mode === "daily" ? `Career Path #${dayNumber()}` : "Career Path (practice)";
    const card = S.fouls === 0 ? "clean sheet" : `${S.fouls} ${S.fouls === 1 ? "foul" : "fouls"}`;
    const mys = S.mystery ? " · mystery mode" : "";
    return `${head}\n${fmt(S.elapsed)} · ${card} · ${S.hints} ${S.hints === 1 ? "hint" : "hints"}${mys}\n${"🟩".repeat(S.puz.player.clubs.length)}`;
  }

  // ---------- Wiring ----------
  $("btn-undo").addEventListener("click", undo);
  $("btn-clear").addEventListener("click", () => { if (!S.done) { S.path = []; render(); } });
  $("btn-hint").addEventListener("click", hint);
  $("btn-reveal").addEventListener("click", reveal);
  $("mode-daily").addEventListener("click", () => start("daily"));
  $("mode-random").addEventListener("click", () => start("random"));
  $("btn-next").addEventListener("click", () => start("random"));
  $("btn-close").addEventListener("click", () => { $("result").hidden = true; });
  $("result").addEventListener("click", (e) => { if (e.target.id === "result") $("result").hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("result").hidden = true; });
  $("mystery").addEventListener("change", (e) => {
    S.mystery = e.target.checked;
    store.set("cp-mystery", S.mystery);
    renderPlayer();
  });
  $("btn-share").addEventListener("click", async () => {
    const text = shareText();
    try {
      await navigator.clipboard.writeText(text);
      $("btn-share").textContent = "Copied";
    } catch {
      $("btn-share").textContent = "Copy failed";
      $("result-stats").textContent = text;
    }
    setTimeout(() => ($("btn-share").textContent = "Copy result"), 1600);
  });

  window.CP_DEBUG = () => S; // handy for testing in the console
  start("daily");
})();
