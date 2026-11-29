// Shared helpers for the player and host screens.
(function () {
  const cfg = window.ARENA_CONFIG;
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: false },
    realtime: { params: { eventsPerSecond: 5 } }
  });

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw new Error(cleanError(error.message));
    return data;
  }

  function cleanError(m) {
    return (m || "Something went wrong").replace(/^.*?ERROR:\s*/i, "");
  }

  // Watch one room: realtime push, with a polling fallback for weak networks.
  function watchRoom(code, onChange, pollMs) {
    let last = "";
    const fire = (row) => {
      const key = row ? row.state + ":" + row.q_idx + ":" + row.q_started_at : "";
      if (key !== last) { last = key; onChange(row); }
    };
    const channel = sb.channel("room-" + code)
      .on("postgres_changes", { event: "*", schema: "public", table: "ioe_rooms", filter: "code=eq." + code },
          (p) => fire(p.new))
      .subscribe();
    const poll = async () => {
      const { data } = await sb.from("ioe_rooms").select("*").eq("code", code).maybeSingle();
      if (data) fire(data);
    };
    poll();
    const t = setInterval(poll, pollMs || 3000);
    return () => { clearInterval(t); sb.removeChannel(channel); };
  }

  function el(html) {
    const t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Prompts may contain $...$ maths (KaTeX) and simple text; escape HTML, keep maths.
  function renderMath(node) {
    if (window.renderMathInElement) {
      window.renderMathInElement(node, {
        delimiters: [{ left: "$", right: "$", display: false }],
        throwOnError: false
      });
    }
  }

  function parseNumber(s) {
    if (s == null) return NaN;
    let t = String(s).trim().replace(/,/g, "").replace(/\s+/g, "");
    t = t.replace(/[x×]10\^?/i, "e");          // 4.8x10^20 or 4.8×10^20
    if (/^-?\d*\.?\d+(e[-+]?\d+)?%$/i.test(t)) return parseFloat(t) / 100;
    return /^-?\d*\.?\d+(e[-+]?\d+)?$/i.test(t) ? parseFloat(t) : NaN;
  }

  function fmtNumber(x) {
    if (x == null || isNaN(x)) return "–";
    const a = Math.abs(x);
    if (a !== 0 && (a >= 1e7 || a < 1e-3)) {
      const e = Math.floor(Math.log10(a)), m = x / Math.pow(10, e);
      return (Math.round(m * 1000) / 1000) + " × 10^" + e;
    }
    if (Number.isInteger(x)) return x.toLocaleString("en-IN");
    return String(Math.round(x * 1000) / 1000);
  }

  function answerText(q) {
    if (!q || !q.answer) return "";
    const v = q.answer.value;
    if (q.kind === "mcq") return q.options[v];
    if (q.kind === "chinchilla") return "about " + fmtNumber(v) + "B parameters (loss " + q.answer.best_loss + ")";
    return fmtNumber(v);
  }

  function joinUrl(code) {
    const base = location.href.replace(/[^/]*$/, "");
    return base + "index.html?room=" + encodeURIComponent(code);
  }

  window.Arena = { sb, rpc, watchRoom, el, esc, renderMath, parseNumber, fmtNumber, answerText, joinUrl, cfg };
})();
