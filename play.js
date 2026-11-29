// Player screen: join a room, answer each round, see your score.
(function () {
  const A = window.Arena;
  const app = document.getElementById("app");
  const params = new URLSearchParams(location.search);
  let me = null;           // {code, player_id, player_key, name, roll}
  let stopWatch = null;
  let timerHandle = null;
  let currentKey = "";

  function stored(code) {
    try { return JSON.parse(localStorage.getItem("ioe_player_" + code) || "null"); } catch (e) { return null; }
  }
  function store(p) {
    try { localStorage.setItem("ioe_player_" + p.code, JSON.stringify(p)); localStorage.setItem("ioe_last_roll", p.roll); localStorage.setItem("ioe_last_name", p.name); } catch (e) {}
  }

  // ------------------------------------------------------------ join
  function showJoin(msg) {
    const code = (params.get("room") || "").toUpperCase();
    let lastRoll = "", lastName = "";
    try { lastRoll = localStorage.getItem("ioe_last_roll") || ""; lastName = localStorage.getItem("ioe_last_name") || ""; } catch (e) {}
    app.innerHTML = "";
    const f = A.el(`
      <form class="card" autocomplete="off">
        <h1>Join the game</h1>
        <p class="muted">Use your real roll number: points count towards the semester league.</p>
        <label>Room code</label>
        <input type="text" name="code" maxlength="6" value="${A.esc(code)}" style="text-transform:uppercase;letter-spacing:3px" required>
        <label>Roll number</label>
        <input type="text" name="roll" maxlength="20" value="${A.esc(lastRoll)}" required>
        <label>Name (shown on the leaderboard)</label>
        <input type="text" name="name" maxlength="40" value="${A.esc(lastName)}" required>
        <label>Where are you?</label>
        <div class="radio">
          <label><input type="radio" name="mode" value="room" checked><span>In the room</span></label>
          <label><input type="radio" name="mode" value="online"><span>Online</span></label>
        </div>
        <div style="margin-top:16px"><button type="submit" style="width:100%">Join</button></div>
        <div class="msg err">${A.esc(msg || "")}</div>
      </form>`);
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const btn = f.querySelector("button"); btn.disabled = true;
      try {
        const r = await A.rpc("ioe_join", { p_code: fd.get("code"), p_roll: fd.get("roll"), p_name: fd.get("name"), p_mode: fd.get("mode") });
        me = r; store(r);
        history.replaceState(null, "", "?room=" + r.code);
        start();
      } catch (err) {
        btn.disabled = false;
        f.querySelector(".msg").textContent = err.message;
      }
    });
    app.appendChild(f);
  }

  // ------------------------------------------------------------ game loop
  function start() {
    if (stopWatch) stopWatch();
    stopWatch = A.watchRoom(me.code, onRoom, 4000);
  }

  async function onRoom(room) {
    const key = room.state + ":" + room.q_idx;
    if (key === currentKey && room.state !== "reveal") return;
    currentKey = key;
    clearInterval(timerHandle);
    try {
      const q = await A.rpc("ioe_question", { p_code: me.code });
      if (q.state === "lobby") return showLobby(q);
      if (q.state === "question") return showQuestion(q);
      if (q.state === "reveal") return showReveal(q);
      if (q.state === "done") return showDone(q);
    } catch (err) {
      app.innerHTML = `<div class="card"><p class="msg err">${A.esc(err.message)}</p></div>`;
    }
  }

  function header(q) {
    return `<div class="row" style="justify-content:space-between">
      <div><strong>${A.esc(q.game)}</strong><div class="muted" style="font-size:13px">${A.esc(me.name)} · ${A.esc(me.roll)}</div></div>
      <div class="counter" style="text-align:right">${q.q_idx >= 0 ? "Round " + (q.q_idx + 1) + " of " + q.q_count : ""}</div></div>`;
  }

  function showLobby(q) {
    app.innerHTML = `<div class="card soft">${header(q)}</div>
      <div class="card" style="text-align:center"><h2>You're in.</h2>
      <p class="muted">Watch the projector. The first round starts when your instructor is ready.</p></div>`;
  }

  async function showQuestion(q) {
    const status = await A.rpc("ioe_my_status", { p_code: me.code, p_player: me.player_id }).catch(() => ({}));
    app.innerHTML = "";
    const card = A.el(`<div class="card">${header(q)}
      <div class="timer"><div></div></div><div class="counter"><span class="secs"></span></div>
      <div class="prompt">${A.esc(q.prompt)}</div><div class="input"></div><div class="msg"></div></div>`);
    app.appendChild(card);
    A.renderMath(card.querySelector(".prompt"));
    const box = card.querySelector(".input"), msg = card.querySelector(".msg");

    const lock = (text, ok) => {
      box.querySelectorAll("button,input").forEach((b) => (b.disabled = true));
      msg.className = "msg " + (ok ? "ok" : "err"); msg.textContent = text;
    };
    const send = async (value) => {
      try {
        const r = await A.rpc("ioe_submit", { p_code: me.code, p_player: me.player_id, p_key: me.player_key, p_answer: { value } });
        lock(r.message, r.ok);
      } catch (err) {
        msg.className = "msg err"; msg.textContent = err.message;
        if (/join again/.test(err.message)) setTimeout(() => showJoin(err.message), 1500);
      }
    };

    if (q.kind === "mcq") {
      const opts = A.el(`<div class="options"></div>`);
      q.options.forEach((o, i) => {
        const b = A.el(`<button type="button"><span class="tag">${"ABCD"[i]}</span><span class="t">${A.esc(o)}</span></button>`);
        b.addEventListener("click", () => { b.classList.add("chosen"); send(i); });
        opts.appendChild(b);
      });
      box.appendChild(opts); A.renderMath(opts);
    } else {
      const hint = { numeric: "Enter a number (3 decimal places).", estimate: "Your best guess (e.g. 4, 0.25 or 4.8e20).",
                     crowd: "One word or a short phrase.", chinchilla: "Parameters in billions, e.g. 2.5" }[q.kind];
      const f = A.el(`<form class="row"><input type="${q.kind === "crowd" ? "text" : "text"}" inputmode="${q.kind === "crowd" ? "text" : "decimal"}" placeholder="${hint}" maxlength="30" autofocus>
        <button type="submit" style="flex:0 0 auto">Submit</button></form>`);
      f.addEventListener("submit", (e) => {
        e.preventDefault();
        const raw = f.querySelector("input").value;
        if (q.kind === "crowd") { if (raw.trim()) send(raw.trim()); return; }
        const v = A.parseNumber(raw);
        if (isNaN(v)) { msg.className = "msg err"; msg.textContent = "Please enter a number."; return; }
        send(v);
      });
      box.appendChild(f);
      setTimeout(() => f.querySelector("input").focus(), 50);
    }
    if (status && status.answered) lock("Answer locked in.", true);

    // countdown
    const end = Date.now() + q.remaining_ms, total = q.seconds * 1000;
    const bar = card.querySelector(".timer > div"), secs = card.querySelector(".secs");
    const tick = () => {
      const left = Math.max(0, end - Date.now());
      bar.style.width = (100 * left / total) + "%";
      secs.textContent = left > 0 ? Math.ceil(left / 1000) + " s" : "Time is up";
      if (left <= 0) { clearInterval(timerHandle); box.querySelectorAll("button,input").forEach((b) => (b.disabled = true)); }
    };
    tick(); timerHandle = setInterval(tick, 250);
  }

  async function showReveal(q) {
    const s = await A.rpc("ioe_my_status", { p_code: me.code, p_player: me.player_id });
    let verdict;
    if (!s.answered) verdict = `<div class="result bad">No answer this round</div>`;
    else if (q.kind === "crowd") verdict = `<div class="result ${s.points > 0 ? "good" : "bad"}">+${s.points} points</div>
        <div class="muted">You said “${A.esc(s.my_answer && s.my_answer.value)}”.</div>`;
    else if (q.kind === "estimate" || q.kind === "chinchilla") verdict = `<div class="result ${s.points > 0 ? "good" : "bad"}">+${s.points} points</div>
        <div class="muted">Your answer: ${A.esc(A.fmtNumber(s.my_answer && s.my_answer.value))}${s.my_answer && s.my_answer.loss ? " (loss " + s.my_answer.loss + ")" : ""}</div>`;
    else verdict = `<div class="result ${s.correct ? "good" : "bad"}">${s.correct ? "Correct" : "Not this time"} · +${s.points}</div>`;
    const ans = q.kind === "crowd" ? "" : `<p><strong>Answer:</strong> <span class="ans">${A.esc(A.answerText(q))}</span></p>`;
    app.innerHTML = `<div class="card soft">${header(q)}</div>
      <div class="card">${verdict}${ans}
      ${q.explanation ? `<div class="explain">${A.esc(q.explanation)}</div>` : ""}
      <p class="muted" style="margin-top:12px">Total ${s.total} · rank ${s.rank} of ${s.players}</p></div>`;
    A.renderMath(app);
  }

  async function showDone(q) {
    const s = await A.rpc("ioe_my_status", { p_code: me.code, p_player: me.player_id });
    const top = await A.rpc("ioe_leaderboard", { p_code: me.code, p_limit: 5 });
    const rows = top.map((r) => `<tr><td>${r.rank}</td><td>${A.esc(r.name)}</td><td class="num">${r.total}</td></tr>`).join("");
    app.innerHTML = `<div class="card soft">${header(q)}</div>
      <div class="card" style="text-align:center"><h2>Game over</h2>
      <div class="big">${s.total}</div><p class="muted">points · rank ${s.rank} of ${s.players}</p></div>
      <div class="card"><h3>Top five</h3><table class="board"><tr><th>#</th><th>Name</th><th style="text-align:right">Points</th></tr>${rows}</table></div>`;
    if (stopWatch) { stopWatch(); stopWatch = null; }
  }

  // ------------------------------------------------------------ boot
  const code = (params.get("room") || "").toUpperCase();
  const saved = code && stored(code);
  if (saved) { me = saved; start(); } else showJoin();
})();
