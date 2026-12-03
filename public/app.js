/* Rébus Battle — Julia vs Florio */
const NAMES = { julia: "Julia", florio: "Florio" };
const other = (p) => (p === "julia" ? "florio" : "julia");
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const S = {
  me: NAMES[localStorage.getItem("rebu.me")] ? localStorage.getItem("rebu.me") : null,
  code: localStorage.getItem("rebu.code") || "",
  config: { ai: false, images: false, codeRequired: false },
  puzzles: [],
  draft: null,
  poll: 0,
};
const app = $("#app");
const BASE_TITLE = document.title;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- réseau ---------- */
async function api(path, body) {
  const res = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      "x-rebu-player": S.me || "",
      "x-rebu-code": encodeURIComponent(S.code),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data.error || "Le serveur ne répond pas. Réessaie.");
    err.status = res.status;
    throw err;
  }
  return data;
}

// Une instance serveur fraîche peut rater les premiers appels à l'IA : on insiste, en espaçant.
async function insist(ask, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      return await ask();
    } catch (err) {
      if (i >= tries || (err.status && err.status < 500)) throw err;
      await new Promise((done) => setTimeout(done, 1200 * i));
    }
  }
}

/* ---------- effets ---------- */
const fx = (() => {
  const canvas = $("#fx");
  const ctx = canvas.getContext("2d");
  const colors = ["#ffd60a", "#ff4fa3", "#37d6ff", "#ffffff", "#8b3dff", "#3dffa2"];
  let parts = [];
  let raf = 0;
  let last = 0;
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener("resize", resize);
  resize();
  function tick(now) {
    const dt = Math.min(0.04, (now - last) / 1000 || 0.016);
    last = now;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.life > 0);
    for (const p of parts) {
      p.vy += p.g * dt;
      p.vx *= 1 - p.drag * dt;
      p.vy *= 1 - p.drag * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.life -= dt;
      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life * 2.5);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.spark) ctx.fillRect(-p.size * 2, -p.size / 4, p.size * 4, p.size / 2);
      else ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size / 1.5);
      ctx.restore();
    }
    raf = parts.length ? requestAnimationFrame(tick) : 0;
    if (!raf) ctx.clearRect(0, 0, innerWidth, innerHeight);
  }
  function burst(x, y, { count = 90, power = 900, spark = false, gravity = 1400 } = {}) {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = power * (0.25 + Math.random() * 0.75);
      parts.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - (spark ? 0 : power * 0.35),
        g: spark ? 300 : gravity,
        drag: spark ? 3.2 : 1.2,
        rot: spark ? a : Math.random() * 6,
        vr: spark ? 0 : (Math.random() - 0.5) * 14,
        size: spark ? 5 + Math.random() * 6 : 8 + Math.random() * 8,
        life: spark ? 0.5 + Math.random() * 0.4 : 1.4 + Math.random() * 1.2,
        color: colors[(Math.random() * colors.length) | 0],
        spark,
      });
    }
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  return { burst };
})();

let toastTimer = 0;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 3200);
}

/* ---------- rendu des pièces ---------- */
function pieceHTML(p, cap) {
  if (p.kind === "text") {
    const long = (p.value || "").length > 3 ? " long" : "";
    return `<div class="piece text"><span class="letters${long}">${esc(p.value || "?")}</span></div>`;
  }
  const photo = p.img && p.show !== "emoji";
  const inner = photo
    ? `<img alt="" src="${imgUrl(p.img)}" data-raw="/api/img?id=${esc(p.img)}" onerror="if(this.src.indexOf(this.dataset.raw)<0)this.src=this.dataset.raw">`
    : `<span class="emoji">${esc(p.emoji || "?")}</span>`;
  return `<div class="piece${photo ? " photo" : ""}${p.loading ? " loading" : ""}">${inner}${cap ? `<span class="cap">${esc(cap)}</span>` : ""}</div>`;
}
// Redimensionnée et convertie par le CDN d'images de Netlify ; repli sur l'original si le CDN échoue.
const imgUrl = (id) => `/.netlify/images?url=${encodeURIComponent("/api/img?id=" + id)}&w=480&q=80`;
const rebusHTML = (pieces, withWords) =>
  `<div class="rebus">${pieces
    .map((p) => pieceHTML(p, withWords && p.kind === "image" ? p.value : ""))
    .join('<span class="plus">+</span>')}</div>`;

const avatar = (who) => `<span class="avatar ${who}" role="img" aria-label="${NAMES[who]}"></span>`;
const diffTag = (d) => `<span class="tag${d === "difficile" ? " hard" : ""}">${d === "difficile" ? "Difficile" : "Facile"}</span>`;
const day = (t) => new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const pts = (n) => `${n} pt${n > 1 ? "s" : ""}`;

function scores() {
  const s = { julia: 0, florio: 0 };
  for (const p of S.puzzles) {
    s[p.solver] += p.points || 0;
    s[p.creator] += p.creatorPoints || 0;
  }
  return s;
}
const shareLink = (id) => `${location.origin}/?p=${id}`;
const waLink = (p) =>
  "https://wa.me/?text=" +
  encodeURIComponent(
    `Rébus Battle : je t'ai préparé un rébus ${p.difficulty === "difficile" ? "difficile" : "facile"}. À toi de jouer ! ${shareLink(p.id)}`,
  );

/* ---------- écran VS ---------- */
function startLanding() {
  const vs = $("#vs");
  const arena = $(".arena", vs);
  setTimeout(() => {
    arena.classList.add("shake");
    const r = arena.getBoundingClientRect();
    fx.burst(r.left + r.width / 2, r.top + r.height * 0.55, { count: 120, power: 1500, spark: true });
    fx.burst(r.left + r.width / 2, r.top + r.height * 0.55, { count: 50, power: 800 });
  }, 870);
  setTimeout(() => $(".duo", vs).classList.add("idle"), 1600);

  const target = new URLSearchParams(location.search).get("p");
  if (target) $("#cta").textContent = "Relever le défi";
  $("#cta").addEventListener("click", () => {
    const r = $("#cta").getBoundingClientRect();
    fx.burst(r.left + r.width / 2, r.top, { count: 60, power: 900 });
    vs.classList.add("leaving");
    setTimeout(() => {
      vs.remove();
      document.documentElement.classList.remove("landing");
      app.hidden = false;
      const hash = target ? `#p/${target}` : "#home";
      if (location.hash === hash) render();
      else location.hash = hash;
    }, 380);
  });

  if (S.me) {
    api("state")
      .then((d) => {
        S.puzzles = d.puzzles;
        const s = scores();
        const el = $("#scoreline");
        el.innerHTML = `<small>Julia</small><span class="s-julia">${s.julia}</span><small>—</small><span class="s-florio">${s.florio}</span><small>Florio</small>`;
        el.hidden = false;
        const todo = S.puzzles.filter((p) => p.status === "open" && p.solver === S.me).length;
        if (todo && !target) $("#cta").textContent = todo > 1 ? `${todo} rébus t'attendent` : "Un rébus t'attend";
      })
      .catch(() => {});
  }
}

/* ---------- navigation ---------- */
function topbar() {
  return `<div class="topbar">
    <button class="brand" data-go="#home">Rébus <b>Battle</b></button>
    ${S.me ? `<button class="btn btn-ghost btn-small" data-go="#who">Je suis ${NAMES[S.me]}</button>` : ""}
  </div>`;
}
function show(html) {
  app.innerHTML = `<div class="view">${html}</div>`;
  scrollTo(0, 0);
}
function render() {
  clearInterval(S.poll);
  if ($("#vs")) return;
  const hash = location.hash || "#home";
  if (S.config.codeRequired && !S.code) return viewCode();
  if (!S.me || hash === "#who") return viewWho();
  if (hash === "#create") return viewCreate();
  if (hash.startsWith("#p/")) return viewPuzzle(hash.slice(3));
  return viewHome();
}
addEventListener("hashchange", render);
document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go]");
  if (go) {
    const hash = go.dataset.go;
    if (location.hash === hash) render();
    else location.hash = hash;
  }
});
function fatal(err) {
  if (err.status === 401 && S.config.codeRequired) {
    S.code = "";
    localStorage.removeItem("rebu.code");
    return viewCode("Code incorrect.");
  }
  show(`${topbar()}<div class="card stack center"><h2>Oups</h2><p>${esc(err.message)}</p><button class="btn btn-primary" data-go="#home">Réessayer</button></div>`);
}

/* ---------- code d'accès / choix du joueur ---------- */
function viewCode(error) {
  show(`<div class="card stack" style="margin-top:18vh">
    <h2>Code d'accès</h2>
    <p class="muted">Le ring est privé. Demande le code à Julia ou Florio.</p>
    <form id="code-form" class="stack">
      <input type="text" id="code" autocomplete="off" autocapitalize="off" placeholder="Code" required>
      ${error ? `<p class="tries">${esc(error)}</p>` : ""}
      <button class="btn btn-yellow">Entrer</button>
    </form></div>`);
  $("#code-form").addEventListener("submit", (e) => {
    e.preventDefault();
    S.code = $("#code").value.trim();
    localStorage.setItem("rebu.code", S.code);
    render();
  });
}
function viewWho() {
  show(`<div style="margin-top:10vh" class="stack center">
    <h2>Qui es-tu ?</h2>
    <div class="who">
      <button class="w-julia" data-who="julia">${avatar("julia")}Julia</button>
      <button class="w-florio" data-who="florio">${avatar("florio")}Florio</button>
    </div>
    <p class="muted small">Ton choix est gardé sur ce téléphone.</p></div>`);
  app.querySelectorAll("[data-who]").forEach((b) =>
    b.addEventListener("click", () => {
      S.me = b.dataset.who;
      localStorage.setItem("rebu.me", S.me);
      if (location.hash === "#who" || !location.hash) location.hash = "#home";
      else render();
    }),
  );
}

/* ---------- accueil ---------- */
function itemHTML(p) {
  const mine = p.creator === S.me;
  const todo = p.status === "open" && !mine;
  const title = p.answer ? esc(p.answer) : "Rébus mystère";
  let meta = `${mine ? `Pour ${NAMES[p.solver]}` : `De ${NAMES[p.creator]}`} · ${day(p.createdAt)}`;
  let right = "";
  if (todo) right = `<span class="go">Jouer</span>`;
  else if (p.status === "open") right = `<span class="tag wait">En attente</span>`;
  else if (p.status === "solved") right = `<span class="gain c-${p.solver}">+${p.points}</span>`;
  else right = `<span class="tag lost">Abandon</span>`;
  if (p.status === "solved") meta += ` · trouvé en ${p.attempts} essai${p.attempts > 1 ? "s" : ""}`;
  return `<button class="item${todo ? " todo" : ""}" data-go="#p/${p.id}">
    ${avatar(p.creator)}
    <span class="grow"><span class="title">${title} ${diffTag(p.difficulty)}</span><span class="meta">${meta}</span></span>
    ${right}</button>`;
}
function homeHTML() {
  const s = scores();
  const you = other(S.me);
  const todo = S.puzzles.filter((p) => p.status === "open" && p.solver === S.me);
  const waiting = S.puzzles.filter((p) => p.status === "open" && p.creator === S.me);
  const done = S.puzzles.filter((p) => p.status !== "open");
  const side = (who) => `<div class="side${S.me === who ? " me" : ""}${s[who] > s[other(who)] ? " lead" : ""}">
      ${avatar(who)}<span class="name c-${who}">${NAMES[who]}</span><span class="pts">${s[who]}</span></div>`;
  document.title = todo.length ? `(${todo.length}) À toi de jouer — Rébus Battle` : BASE_TITLE;
  return `${topbar()}
    <div class="card board">${side("julia")}<div class="mid">VS</div>${side("florio")}</div>
    <h3>À toi de jouer</h3>
    <div class="stack">${
      todo.length
        ? todo.map(itemHTML).join("")
        : `<div class="empty">Rien à deviner pour l'instant.<br>Envoie un rébus à ${NAMES[you]} pour relancer le match.</div>`
    }</div>
    <button class="btn btn-cta" style="margin-top:20px" data-go="#create">Créer un rébus</button>
    ${waiting.length ? `<h3>En attente chez ${NAMES[you]}</h3><div class="stack">${waiting.map(itemHTML).join("")}</div>` : ""}
    <h3>Historique</h3>
    <div class="stack">${done.length ? done.map(itemHTML).join("") : `<div class="empty">Aucun rébus terminé. Le premier point est à prendre.</div>`}</div>`;
}
async function viewHome() {
  if (!S.puzzles.length) show(`${topbar()}<p class="center muted" style="margin-top:20vh">Chargement du ring…</p>`);
  else show(homeHTML());
  const refresh = async (silent) => {
    try {
      const before = new Set(S.puzzles.filter((p) => p.status === "open" && p.solver === S.me).map((p) => p.id));
      const { puzzles } = await api("state");
      const changed = JSON.stringify(puzzles) !== JSON.stringify(S.puzzles);
      S.puzzles = puzzles;
      if ((location.hash || "#home") !== "#home") return;
      if (!silent || changed) {
        const y = scrollY;
        app.innerHTML = `<div class="view" style="animation:none">${homeHTML()}</div>`;
        scrollTo(0, y);
      }
      const fresh = puzzles.find((p) => p.status === "open" && p.solver === S.me && !before.has(p.id));
      if (silent && fresh) toast(`Nouveau rébus de ${NAMES[fresh.creator]} : à toi de jouer`);
    } catch (err) {
      if (!silent) fatal(err);
    }
  };
  await refresh(false);
  S.poll = setInterval(() => document.visibilityState === "visible" && refresh(true), 20000);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !$("#vs") && (location.hash || "#home") === "#home" && S.me) render();
});

/* ---------- création ---------- */
function newDraft() {
  return { answer: "", difficulty: "facile", guidance: "", hint: "", reading: "", pieces: [], busy: false };
}
function editorHTML() {
  const d = S.draft;
  if (!d.pieces.length)
    return `<div class="empty">Ton rébus apparaîtra ici.<br>${
      S.config.ai ? "Lance l'IA, ou compose-le à la main." : "Compose-le à la main avec les boutons ci-dessous."
    }</div>`;
  return (
    rebusHTML(d.pieces, false) +
    (d.reading ? `<p class="reading small">${esc(d.reading)}</p>` : "") +
    `<div class="editor">${d.pieces
      .map((p, i) => {
        const isImg = p.kind === "image";
        return `<div class="ed" data-i="${i}">
          ${pieceHTML(p)}
          <div class="fields">
            <div class="inputs${isImg ? "" : " one"}">
              <input type="text" data-f="value" value="${esc(p.value)}" placeholder="${isImg ? "Mot à illustrer" : "Lettres"}" aria-label="${isImg ? "Mot à illustrer" : "Lettres affichées"}" maxlength="40">
              ${isImg ? `<input type="text" data-f="emoji" value="${esc(p.emoji)}" placeholder="Emoji" aria-label="Emoji" maxlength="8" style="text-align:center">` : ""}
            </div>
            <div class="actions">
              ${isImg && S.config.images ? `<button class="btn btn-small btn-primary" data-act="draw" ${p.loading ? "disabled" : ""}>${p.loading ? "Image…" : p.img ? "Autre image" : "Créer l'image"}</button>` : ""}
              ${isImg && p.img ? `<button class="btn btn-small" data-act="toggle">${p.show === "emoji" ? "Voir image" : "Voir emoji"}</button>` : ""}
              <button class="btn btn-small btn-ghost" data-act="del" aria-label="Supprimer cet élément">Retirer</button>
            </div>
          </div></div>`;
      })
      .join("")}</div>`
  );
}
const paintEditor = () => {
  const el = $("#editor");
  if (el) el.innerHTML = editorHTML();
};
async function drawPiece(piece) {
  if (!piece.value.trim()) return toast("Écris d'abord le mot à illustrer.");
  piece.loading = true;
  paintEditor();
  try {
    const ask = () => api("draw", { word: piece.value, visual: piece.visual || "" });
    const { img } = await insist(ask); // un raté passager ne doit pas coûter l'image
    piece.img = img;
    piece.show = "img";
  } catch (err) {
    toast(piece.emoji ? `Image ratée pour « ${piece.value} », l'emoji reste en place.` : err.message);
  }
  piece.loading = false;
  paintEditor();
}
async function generate() {
  const d = S.draft;
  if (!d.answer.trim()) return toast("Écris d'abord le mot à faire deviner.");
  d.busy = true;
  const btn = $("#gen");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> L'IA découpe le mot…`;
  try {
    const ask = () => api("generate", { answer: d.answer, difficulty: d.difficulty, guidance: d.guidance });
    const out = await insist(ask);
    d.reading = out.reading;
    d.pieces = out.pieces.map((p) => ({ ...p, img: "", show: "emoji", loading: false }));
    paintEditor();
    if (S.config.images) d.pieces.filter((p) => p.kind === "image").forEach(drawPiece);
  } catch (err) {
    toast(err.message);
  }
  d.busy = false;
  if ($("#gen")) {
    $("#gen").disabled = false;
    $("#gen").textContent = d.pieces.length ? "Relancer l'IA" : "Créer avec l'IA";
  }
}
function viewCreate() {
  const d = (S.draft ||= newDraft());
  const you = NAMES[other(S.me)];
  show(`${topbar()}
    <h2>Nouveau rébus pour <span class="c-${other(S.me)}">${you}</span></h2>
    <div class="stack">
      <label class="field">Mot ou nom à faire deviner
        <input type="text" id="answer" value="${esc(d.answer)}" placeholder="Ex : Loupi" maxlength="60" autocomplete="off" autocapitalize="words">
      </label>
      <div class="seg" role="group" aria-label="Difficulté">
        <button type="button" data-d="facile" aria-pressed="${d.difficulty === "facile"}">Facile<small>3 pts max</small></button>
        <button type="button" data-d="difficile" aria-pressed="${d.difficulty === "difficile"}">Difficile<small>6 pts max</small></button>
      </div>
      <label class="field">Consigne pour l'IA <span class="opt">(optionnel)</span>
        <textarea id="guidance" maxlength="400" placeholder="Ex : commence par un animal, évite les lettres seules…">${esc(d.guidance)}</textarea>
      </label>
      <button class="btn btn-primary btn-block" id="gen" ${S.config.ai ? "" : "disabled"}>${d.pieces.length ? "Relancer l'IA" : "Créer avec l'IA"}</button>
      ${S.config.ai ? "" : `<p class="small muted center">IA non branchée : ajoute la clé ANTHROPIC_API_KEY dans Netlify. En attendant, compose à la main.</p>`}
      <div id="editor">${editorHTML()}</div>
      <div class="row">
        <button class="btn btn-small" id="add-img">+ Image</button>
        <button class="btn btn-small" id="add-txt">+ Lettres</button>
      </div>
      <label class="field">Indice <span class="opt">(optionnel, coûte 1 point à ${you})</span>
        <input type="text" id="hint" value="${esc(d.hint)}" maxlength="200" placeholder="Ex : il skie mieux qu'il ne cuisine">
      </label>
      <button class="btn btn-cta" id="send">Envoyer à ${you}</button>
    </div>`);

  $("#answer").addEventListener("input", (e) => (d.answer = e.target.value));
  $("#guidance").addEventListener("input", (e) => (d.guidance = e.target.value));
  $("#hint").addEventListener("input", (e) => (d.hint = e.target.value));
  app.querySelectorAll("[data-d]").forEach((b) =>
    b.addEventListener("click", () => {
      d.difficulty = b.dataset.d;
      app.querySelectorAll("[data-d]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    }),
  );
  $("#gen").addEventListener("click", generate);
  $("#add-img").addEventListener("click", () => {
    d.pieces.push({ kind: "image", value: "", emoji: "", img: "", show: "emoji" });
    paintEditor();
  });
  $("#add-txt").addEventListener("click", () => {
    d.pieces.push({ kind: "text", value: "" });
    paintEditor();
  });
  const editor = $("#editor");
  // Pendant la saisie on ne redessine que les aperçus : les champs gardent le focus.
  editor.addEventListener("input", (e) => {
    const row = e.target.closest(".ed");
    if (!row || !e.target.dataset.f) return;
    const piece = d.pieces[+row.dataset.i];
    piece[e.target.dataset.f] = e.target.value;
    if (e.target.dataset.f === "emoji" && !piece.img) piece.show = "emoji";
    $(".piece", row).outerHTML = pieceHTML(piece);
    $(".rebus", editor).outerHTML = rebusHTML(d.pieces, false);
  });
  editor.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    const i = +e.target.closest(".ed").dataset.i;
    const piece = d.pieces[i];
    if (act === "del") d.pieces.splice(i, 1);
    if (act === "toggle") piece.show = piece.show === "emoji" ? "img" : "emoji";
    if (act === "draw") return drawPiece(piece);
    paintEditor();
  });
  $("#send").addEventListener("click", async () => {
    if (!d.answer.trim()) return toast("Il manque le mot à faire deviner.");
    if (!d.pieces.length) return toast("Ton rébus est vide.");
    if (d.pieces.some((p) => p.loading)) return toast("Attends la fin des images.");
    const bad = d.pieces.find((p) => (p.kind === "text" ? !p.value.trim() : !p.img && !p.emoji.trim()));
    if (bad) return toast("Un élément est vide : complète-le ou retire-le.");
    const btn = $("#send");
    btn.disabled = true;
    try {
      const { puzzle } = await api("puzzles", {
        answer: d.answer, difficulty: d.difficulty, hint: d.hint, reading: d.reading,
        pieces: d.pieces.map(({ kind, value, emoji, img, show }) => ({ kind, value, emoji, img, show })),
      });
      S.draft = null;
      S.puzzles.unshift(puzzle);
      viewSent(puzzle);
    } catch (err) {
      btn.disabled = false;
      toast(err.message);
    }
  });
}
function viewSent(p) {
  const you = NAMES[p.solver];
  show(`${topbar()}
    <div class="result" style="margin-top:4vh">
      <div class="big">Envoyé !</div>
      <p>${you} a un rébus à deviner. Préviens-${p.solver === "julia" ? "la" : "le"} :</p>
    </div>
    ${rebusHTML(p.pieces, false)}
    <div class="stack" style="margin-top:16px">
      <a class="btn btn-wa btn-block" href="${waLink(p)}" target="_blank" rel="noopener">Prévenir ${you} sur WhatsApp</a>
      <button class="btn btn-block" id="copy">Copier le lien</button>
      <button class="btn btn-ghost btn-block" data-go="#home">Retour au ring</button>
    </div>`);
  fx.burst(innerWidth / 2, innerHeight * 0.3, { count: 90 });
  $("#copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(shareLink(p.id));
      toast("Lien copié");
    } catch {
      toast(shareLink(p.id));
    }
  });
}

/* ---------- jouer / détail ---------- */
async function viewPuzzle(id) {
  show(`${topbar()}<p class="center muted" style="margin-top:20vh">Le rébus arrive…</p>`);
  let p;
  try {
    p = (await api("puzzle?id=" + encodeURIComponent(id))).puzzle;
  } catch (err) {
    return fatal(err);
  }
  if (p.status === "open" && p.solver === S.me) paintPlay(p);
  else paintDetail(p);
}
const head = (p) => `<div class="versus-mini">${avatar(p.creator)}<span>${NAMES[p.creator]} défie ${NAMES[p.solver]}</span>${diffTag(p.difficulty)}</div>`;

function paintPlay(p, message = "") {
  const mult = p.difficulty === "difficile" ? 2 : 1;
  const next = Math.max(1, (p.attempts === 0 ? 3 : p.attempts === 1 ? 2 : 1) - (p.hintUsed ? 1 : 0)) * mult;
  show(`${topbar()}${head(p)}
    ${rebusHTML(p.pieces, false)}
    <form class="answer-box${message ? " wrong" : ""}" id="guess-form">
      <input type="text" id="guess" placeholder="Ta réponse" autocomplete="off" autocapitalize="characters" maxlength="60" required aria-label="Ta réponse">
      <p class="tries" aria-live="polite">${esc(message)}</p>
      ${p.hintUsed && p.hint ? `<p class="hint">Indice : ${esc(p.hint)}</p>` : ""}
      <button class="btn btn-cta">Valider</button>
      <p class="center small muted">Bonne réponse maintenant : ${pts(next)}</p>
      <div class="row">
        ${p.hasHint && !p.hintUsed ? `<button type="button" class="btn btn-small" id="hint-btn">Indice (−1 pt)</button>` : ""}
        <button type="button" class="btn btn-small btn-ghost" id="giveup">Je donne ma langue au chat</button>
      </div>
    </form>`);
  const send = async (route, body) => {
    try {
      return await api(route, { id: p.id, ...body });
    } catch (err) {
      toast(err.message);
      return null;
    }
  };
  $("#guess-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const guess = $("#guess").value.trim();
    if (!guess) return;
    e.submitter && (e.submitter.disabled = true);
    const out = await send("guess", { guess });
    if (!out) return e.submitter && (e.submitter.disabled = false);
    if (out.correct) return paintDetail(out.puzzle, true);
    paintPlay(out.puzzle, `Raté : « ${guess} » n'est pas la réponse. Essai n°${out.puzzle.attempts + 1}.`);
    $("#guess").focus();
  });
  $("#hint-btn")?.addEventListener("click", async () => {
    const out = await send("hint");
    if (out) paintPlay(out.puzzle);
  });
  $("#giveup").addEventListener("click", async () => {
    if (!confirm(`Abandonner ? ${NAMES[p.creator]} marque 1 point.`)) return;
    const out = await send("giveup");
    if (out) paintDetail(out.puzzle);
  });
}

function paintDetail(p, celebrate = false) {
  const i = S.puzzles.findIndex((x) => x.id === p.id);
  if (i >= 0) S.puzzles[i] = p;
  const mine = p.creator === S.me;
  let status;
  if (p.status === "solved")
    status = `<div class="big">${p.solver === S.me ? "Trouvé !" : `${NAMES[p.solver]} a trouvé`}</div>
      <div class="pts c-${p.solver}">+${pts(p.points)} pour ${NAMES[p.solver]}</div>
      <p class="muted small">${p.attempts} essai${p.attempts > 1 ? "s" : ""}${p.hintUsed ? ", avec indice" : ""}</p>`;
  else if (p.status === "abandoned")
    status = `<div class="big ko">${p.solver === S.me ? "Langue au chat" : `${NAMES[p.solver]} a calé`}</div>
      <div class="pts c-${p.creator}">+${pts(p.creatorPoints)} pour ${NAMES[p.creator]}</div>`;
  else
    status = `<div class="big ko">En attente</div><p class="muted">${NAMES[p.solver]} n'a pas encore trouvé${p.attempts ? ` (${p.attempts} essai${p.attempts > 1 ? "s" : ""})` : ""}.</p>`;
  const wrong = p.guesses.filter((g, n) => !(p.status === "solved" && n === p.guesses.length - 1));
  show(`${topbar()}${head(p)}
    ${rebusHTML(p.pieces, p.answer !== null)}
    <div class="result" style="margin-top:14px">
      ${status}
      ${p.answer ? `<div class="word">${esc(p.answer)}</div>` : ""}
      ${p.reading ? `<p class="reading small">${esc(p.reading)}</p>` : ""}
      ${p.hint ? `<p class="muted small">Indice : ${esc(p.hint)}</p>` : ""}
      ${wrong.length ? `<p class="muted small">Essais ratés : ${wrong.map(esc).join(", ")}</p>` : ""}
    </div>
    <div class="stack" style="margin-top:18px">
      ${p.status === "open" && mine ? `<a class="btn btn-wa btn-block" href="${waLink(p)}" target="_blank" rel="noopener">Relancer ${NAMES[p.solver]} sur WhatsApp</a>` : ""}
      ${p.status !== "open" && !mine ? `<button class="btn btn-cta" data-go="#create">Ma revanche : créer un rébus</button>` : ""}
      <button class="btn btn-ghost btn-block" data-go="#home">Retour au ring</button>
    </div>`);
  if (celebrate) {
    fx.burst(innerWidth / 2, innerHeight * 0.35, { count: 160, power: 1100 });
    setTimeout(() => fx.burst(innerWidth * 0.2, innerHeight * 0.5, { count: 70 }), 250);
    setTimeout(() => fx.burst(innerWidth * 0.8, innerHeight * 0.5, { count: 70 }), 450);
  }
}

/* ---------- démarrage ---------- */
(async function boot() {
  try {
    S.config = { ...S.config, ...(await api("config")) };
  } catch {}
  if (location.hash) {
    $("#vs").remove();
    document.documentElement.classList.remove("landing");
    app.hidden = false;
    render();
  } else {
    startLanding();
  }
})();
