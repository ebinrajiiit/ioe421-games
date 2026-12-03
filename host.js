// Instructor screen (projector): pick a game, open a room, run the rounds.
// Keyboard: Space or Enter = next step (start / reveal / next round).
(function () {
  const A = window.Arena;
  const app = document.getElementById("app");
  const params = new URLSearchParams(location.search);
  let code = (params.get("room") || "").toUpperCase();
  let hostKey = null;
  let room = null, q = null;
  let stopWatch = null, pollHandle = null, timerHandle = null, autoRevealed = false;

  const keyFor = (c) => { try { return localStorage.getItem("ioe_host_" + c); } catch (e) { return null; } };

  // ------------------------------------------------------------ choose a game
  // Where each game is played in the 2-lecture + 1-lab timetable (keyed by the original session number).
  const SLOT = {1: "Lab 1", 2: "Lab 1", 7: "Lecture 5", 13: "Lab 5", 19: "Lab 7", 21: "Lab 8", 22: "Lecture 14",
    24: "Lab 9", 27: "Lecture 17", 29: "Lab 10", 33: "Lab 12", 36: "Lab 13", 38: "Lecture 25", 40: "Lecture 27",
    41: "Lab 14", 42: "Lecture 28"};
  async function showPicker(msg) {
    app.innerHTML = `<h1>Choose a game</h1><p class="muted">Opening a game creates a room code. Students join on their phones or laptops, in the room or online.</p>
      <div class="msg err">${A.esc(msg || "")}</div><div class="games-list"></div>`;
    const list = app.querySelector(".games-list");
    const { data, error } = await A.sb.from("ioe_games").select("*").order("sort");
    if (error) { list.innerHTML = `<p class="msg err">${A.esc(error.message)}</p>`; return; }
    data.forEach((g) => {
      const c = A.el(`<div class="card"><div><h3>${A.esc(g.title)}</h3>
        <div class="muted">${g.session ? (SLOT[g.session] || "Session " + g.session) : ""}${g.unit ? " · Unit " + g.unit : ""} · ${A.esc(g.blurb || "")}</div></div>
        <button>Open room</button></div>`);
      c.querySelector("button").addEventListener("click", async () => {
        try {
          const r = await A.rpc("ioe_create_room", { p_game: g.id });
          try { localStorage.setItem("ioe_host_" + r.code, r.host_key); } catch (e) {}
          location.search = "?room=" + r.code;
        } catch (err) { showPicker(err.message); }
      });
      list.appendChild(c);
      A.renderMath(c);
    });
  }

  // ------------------------------------------------------------ control
  async function act(action) {
    try { room = await A.rpc("ioe_host", { p_code: code, p_key: hostKey, p_action: action }); render(room); }
    catch (err) { alert(err.message); }
  }

  function nextStep() {
    if (!room) return;
    if (room.state === "lobby" || room.state === "reveal") act("next");
    else if (room.state === "question") act("reveal");
  }

  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); nextStep(); }
  });

  function controls() {
    const label = { lobby: "Start first round", question: "Reveal answer", reveal: (room.q_idx + 1 < room.q_count ? "Next round" : "Finish"), done: "" }[room.state];
    const c = A.el(`<div class="controls">
      ${label ? `<button class="go">${label}</button>` : ""}
      <button class="ghost end">End game</button>
      <button class="ghost again">Restart</button>
      <a class="btn ghost" href="host.html">Another game</a>
      <span class="kbd">Space / Enter: next step</span></div>`);
    const go = c.querySelector(".go"); if (go) go.addEventListener("click", nextStep);
    c.querySelector(".end").addEventListener("click", () => { if (confirm("End this game now?")) act("end"); });
    c.querySelector(".again").addEventListener("click", () => { if (confirm("Clear all answers and restart?")) act("restart"); });
    return c;
  }

  function stopPolls() { clearInterval(pollHandle); clearInterval(timerHandle); }

  async function render(r) {
    room = r; stopPolls();
    q = await A.rpc("ioe_question", { p_code: code });
    if (r.state === "lobby") return renderLobby();
    if (r.state === "question") return renderQuestion();
    if (r.state === "reveal") return renderReveal();
    if (r.state === "done") return renderDone();
  }

  // ------------------------------------------------------------ lobby
  function renderLobby() {
    const url = A.joinUrl(code);
    app.innerHTML = "";
    const v = A.el(`<div class="host-grid"><div>
        <h1>${A.esc(q.game)}</h1>
        <p class="muted">${q.q_count} rounds. Join at the address below or scan the code.</p>
        <div class="card code-box"><div class="muted">Room code</div><div class="code">${code}</div>
        <div class="muted" style="font-size:18px;word-break:break-all">${A.esc(url)}</div></div>
      </div><div><div class="card qr"></div>
        <div class="card"><div class="big count">0</div><div class="muted">players joined <span class="online"></span></div><div class="names"></div></div>
      </div></div>`);
    app.appendChild(v); app.appendChild(controls());
    if (window.qrcode) {
      const qr = window.qrcode(0, "M"); qr.addData(url); qr.make();
      v.querySelector(".qr").innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    }
    const refresh = async () => {
      const l = await A.rpc("ioe_lobby", { p_code: code }).catch(() => null);
      if (!l) return;
      v.querySelector(".count").textContent = l.count;
      v.querySelector(".online").textContent = l.online ? "(" + l.online + " online)" : "";
      v.querySelector(".names").innerHTML = l.names.map((n) => `<span>${A.esc(n)}</span>`).join("");
    };
    refresh(); pollHandle = setInterval(refresh, 2000);
  }

  // ------------------------------------------------------------ question
  function optionsHtml(correct) {
    return `<div class="options">${q.options.map((o, i) =>
      `<div class="${correct === i ? "correct" : ""}"><span class="tag">${"ABCD"[i]}</span>${A.esc(o)}</div>`).join("")}</div>`;
  }

  function hintFor(kind) {
    return { numeric: "Type a number on your device.", estimate: "Type your best guess. Closer guesses score more.",
             crowd: "Type one word. You score by agreeing with the class.", chinchilla: "Type a model size in billions of parameters." }[kind] || "";
  }

  function renderQuestion() {
    autoRevealed = false;
    app.innerHTML = "";
    const v = A.el(`<div class="host-grid"><div>
        <div class="muted">${A.esc(q.game)} · round ${q.q_idx + 1} of ${q.q_count}</div>
        <div class="prompt">${A.esc(q.prompt)}</div>
        ${q.kind === "mcq" ? optionsHtml(-1) : `<p class="muted" style="font-size:20px">${hintFor(q.kind)}</p>`}
      </div><div class="card" style="text-align:center">
        <div class="big secs">–</div><div class="timer"><div></div></div>
        <div style="margin-top:14px"><span class="big answered" style="font-size:36px">0</span>
        <div class="muted">answers from <span class="players">0</span> players</div></div>
      </div></div>`);
    app.appendChild(v); app.appendChild(controls());
    A.renderMath(v);
    const end = Date.now() + q.remaining_ms, total = q.seconds * 1000;
    const bar = v.querySelector(".timer > div"), secs = v.querySelector(".secs");
    timerHandle = setInterval(() => {
      const left = Math.max(0, end - Date.now());
      bar.style.width = (100 * left / total) + "%";
      secs.textContent = Math.ceil(left / 1000);
      if (left <= 0 && !autoRevealed) { autoRevealed = true; setTimeout(() => { if (room.state === "question") act("reveal"); }, 1600); }
    }, 200);
    const refresh = async () => {
      const s = await A.rpc("ioe_stats", { p_code: code }).catch(() => null);
      if (!s) return;
      v.querySelector(".answered").textContent = s.answered;
      v.querySelector(".players").textContent = s.players;
      if (s.players > 0 && s.answered >= s.players && !autoRevealed) { autoRevealed = true; setTimeout(() => { if (room.state === "question") act("reveal"); }, 800); }
    };
    refresh(); pollHandle = setInterval(refresh, 1000);
  }

  // ------------------------------------------------------------ reveal
  async function renderReveal() {
    const [s, top] = await Promise.all([A.rpc("ioe_stats", { p_code: code }), A.rpc("ioe_leaderboard", { p_code: code, p_limit: 8 })]);
    let chart = "";
    if (q.kind === "mcq" && s.dist) {
      const max = Math.max(1, ...s.dist);
      chart = `<div class="bars">${s.dist.map((c, i) => `<div class="b ${i === q.answer.value ? "correct" : ""}">
        <div>${"ABCD"[i]}</div><div><div class="fill" style="width:${100 * c / max}%"></div></div><div>${c}</div></div>`).join("")}</div>`;
    } else if (q.kind === "crowd" && s.dist) {
      const max = Math.max(1, ...s.dist.map((d) => d.count));
      chart = `<h3>What the class said</h3><div class="bars">${s.dist.map((d, i) => `<div class="b ${i === 0 ? "correct" : ""}">
        <div>${A.esc(d.word)}</div><div><div class="fill" style="width:${100 * d.count / max}%"></div></div><div>${d.count}</div></div>`).join("")}</div>
        <p class="muted">Divide each count by ${s.answered} and you have the class's probability distribution for the next word.</p>`;
    } else if (s.dist) {
      chart = `<p style="font-size:20px">Median answer: <strong>${A.fmtNumber(s.dist.median)}</strong> · ${s.dist.correct || 0} of ${s.answered} on target</p>`;
    }
    const ansLine = q.kind === "crowd" ? "" : `<p style="font-size:26px">Answer: <strong>${A.esc(A.answerText(q))}</strong></p>`;
    const rows = top.map((r) => `<tr><td>${r.rank}</td><td>${A.esc(r.name)}</td><td class="num">${r.total}</td></tr>`).join("");
    app.innerHTML = "";
    const v = A.el(`<div class="host-grid"><div>
        <div class="muted">${A.esc(q.game)} · round ${q.q_idx + 1} of ${q.q_count}</div>
        <div class="prompt" style="font-size:26px">${A.esc(q.prompt)}</div>
        ${q.kind === "mcq" ? optionsHtml(q.answer.value) : ""}
        ${ansLine}${chart}
        ${q.explanation ? `<div class="explain" style="font-size:19px">${A.esc(q.explanation)}</div>` : ""}
      </div><div class="card"><h3>Leaderboard</h3><table class="board"><tr><th>#</th><th>Name</th><th style="text-align:right">Points</th></tr>${rows}</table></div></div>`);
    app.appendChild(v); app.appendChild(controls());
    A.renderMath(v);
  }

  async function renderDone() {
    const top = await A.rpc("ioe_leaderboard", { p_code: code, p_limit: 10 });
    const rows = top.map((r) => `<tr><td>${r.rank}</td><td>${A.esc(r.name)}</td><td>${A.esc(r.roll)}</td><td class="num">${r.correct}</td><td class="num">${r.total}</td></tr>`).join("");
    app.innerHTML = "";
    const v = A.el(`<div><h1>${A.esc(q.game)}: final standings</h1>
      <div class="card"><table class="board"><tr><th>#</th><th>Name</th><th>Roll</th><th style="text-align:right">On target</th><th style="text-align:right">Points</th></tr>${rows}</table></div>
      <p><a href="league.html">Semester league table</a></p></div>`);
    app.appendChild(v); app.appendChild(controls());
    if (stopWatch) { stopWatch(); stopWatch = null; }
  }

  // ------------------------------------------------------------ boot
  if (!code) { showPicker(); return; }
  hostKey = keyFor(code);
  if (!hostKey) { showPicker("This browser did not open room " + code + ". Open a new room."); return; }
  stopWatch = A.watchRoom(code, (r) => { if (!room || r.state !== room.state || r.q_idx !== room.q_idx) render(r); }, 3000);
})();
