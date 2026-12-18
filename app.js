(() => {
  const D = window.BLESS_DATA;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const PAGE = 150;

  const byKey = new Map(D.blessings.map(b => [b.key, b]));
  const byId = new Map(D.blessings.map(b => [b.id, b]));
  const patches = D.patches;                       // oldest -> newest
  const latest = patches[patches.length - 1];
  const patchByVer = new Map(patches.map(p => [p.version, p]));
  const GROUP_LABEL = {
    "Hero ability (100xxx)": "Hero abilities",
    "General 100xx": "General 100xx",
    "General 101xx": "General 101xx",
    "General 102xx": "General 102xx",
    "Special 200xx": "Special 200xx",
    "Special 210xx": "Special 210xx",
    "Special 220xx": "Neutral-item effects 220xx",
    "Special 230xx": "Item upgrades & grants 230xx",
  };
  const groupLabel = g => GROUP_LABEL[g] || g;

  const TIERS = {
    orange: { label: "Orange", rank: "SSR", order: 0 },
    purple: { label: "Purple", rank: "SR", order: 1 },
    blue: { label: "Blue", rank: "R", order: 2 },
  };
  const inactive = b => b.removed || b.pool_status;
  const tierName = t => TIERS[t] ? `${TIERS[t].label} (${TIERS[t].rank})` : "Unknown";
  const CHANGE = {
    added: { label: "New", cls: "new" },
    changed: { label: "Text changed", cls: "chg" },
    tier: { label: "Tier changed", cls: "chg" },
    buff: { label: "Buffed", cls: "new" },
    nerf: { label: "Nerfed", cls: "del" },
    out_of_pool: { label: "Out of rotation", cls: "del", info: "Removed from regular draws. The game files still contain this blessing." },
    unlisted: { label: "Unconfirmed", cls: "neutral", info: "Found in the files only. Availability and tier are unconfirmed." },
    restored: { label: "Back in rotation", cls: "new", info: "Available in regular draws again." },
    removed: { label: "Removed", cls: "del" },
    translation: { label: "Translation", cls: "neutral" },
  };

  // Patch history per blessing. A blessing that the official notes call new in the
  // first recorded patch gets an "added" entry instead of the plain baseline one.
  const history = new Map();
  const push = (k, e) => (history.get(k) || history.set(k, []).get(k)).push(e);
  const baselineKeys = new Set(D.blessings.filter(b => b.added_in === patches[0].version).map(b => b.key));
  const firstAdded = new Set(patches[0].changes.filter(c => c.type === "added").map(c => c.key));
  baselineKeys.forEach(k => { if (!firstAdded.has(k)) push(k, { patch: patches[0], type: "baseline" }); });
  patches.forEach(p => p.changes.forEach(c => push(c.key, { patch: p, ...c })));
  // Translation-only updates don't count as "changed" for the patch filter or badges.
  const realChanges = p => p.changes.filter(c => c.type !== "translation");
  const touchedIn = v => {
    const p = patchByVer.get(v);
    return realChanges(p).length ? new Set(realChanges(p).map(c => c.key)) : baselineKeys;
  };
  const latestChange = new Map();
  realChanges(latest).forEach(c => (latestChange.get(c.key) || latestChange.set(c.key, []).get(c.key)).push(c));

  // ---------- helpers ----------
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const rich = s => esc(s).replace(/\{(\w+)\}/g, '<span class="ph">{$1}</span>');

  // Real numbers for {placeholders} (community catalog snapshot, see tools/import_fuyou.py).
  // Blessings buffed/nerfed/changed after that snapshot get a "may be outdated" marker.
  const VALUES_DATE = D.values_baseline || "";
  const laterPatches = patches.filter(p => p.version > VALUES_DATE);
  const staleKeys = new Set(laterPatches
    .flatMap(p => p.changes.filter(c => ["buff", "nerf", "changed", "added", "tier"].includes(c.type)).map(c => c.key)));
  // Patches that rebalanced whole groups without listing them (e.g. 146 hero blessings).
  const staleGroups = new Set(laterPatches.flatMap(p => p.rebalanced?.groups || []));
  D.blessings.forEach(b => { if (staleGroups.has(b.group)) staleKeys.add(b.key); });
  const isStale = b => !!VALUES_DATE && staleKeys.has(b.key);
  const valueText = (v, lang) => typeof v === "object" ? (lang === "cn" ? v.cn : v.en) : String(v).replace("~", "–");
  function fill(s, b, lang = "en") {
    return esc(s).replace(/\{(\w+)\}/g, (m, k) => {
      const v = state.values === "num" && b?.values?.[k];
      if (!v) return `<span class="ph">{${k}}</span>`;
      return `<span class="val${isStale(b) ? " stale" : ""}" title="{${k}}${isStale(b) ? " (may be outdated)" : ""}">${esc(valueText(v, lang))}</span>`;
    });
  }
  const iconHtml = (b, cls = "icon") => b.icon
    ? `<img class="${cls}" src="${esc(b.icon)}" alt="" loading="lazy">`
    : `<span class="${cls} blank">✦</span>`;
  const store = {
    get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };

  // Word-level diff (characters for Chinese) using LCS. Placeholders, words, numbers and
  // punctuation are separate tokens so "{k1}Stone" doesn't count as one word.
  const tokens = s => String(s ?? "").match(/\{\w+\}|\s+|[　-鿿＀-￯]|[A-Za-z0-9_'’.-]+|[^\s　-鿿＀-￯]/g) || [];
  const isWord = t => /^[A-Za-z]{2,}|^[一-鿿]$/.test(t);  // carries meaning (not {v1}, %, +, spaces, numbers)
  function lcsTable(x, y) {
    const L = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    return L;
  }
  const wholeLines = (a, b) =>
    `<div class="whole"><span class="lbl">Before</span><del>${rich(a)}</del></div>` +
    `<div class="whole"><span class="lbl">Now</span><ins>${rich(b)}</ins></div>`;
  function diffHtml(a, b) {
    const x = tokens(a), y = tokens(b), n = x.length, m = y.length;
    if (!a || !b || n * m > 400000) return wholeLines(a, b);
    // Compare the meaningful words only: shared "{v1}", "%" and spaces shouldn't make a
    // rewritten effect look similar.
    const xw = x.filter(isWord).map(t => t.toLowerCase()), yw = y.filter(isWord).map(t => t.toLowerCase());
    const wordSim = xw.length + yw.length ? (2 * lcsTable(xw, yw)[0][0]) / (xw.length + yw.length) : 1;
    // Case-insensitive, so "Damage" -> "damage" isn't shown as an edit.
    const xl = x.map(t => t.toLowerCase()), yl = y.map(t => t.toLowerCase());
    const L = lcsTable(xl, yl);
    const ops = [];
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && xl[i] === yl[j]) { ops.push(["=", y[j]]); i++; j++; }
      else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) ops.push(["+", y[j++]]);
      else ops.push(["-", x[i++]]);
    }
    // Separate edits, merging ones divided only by spaces or punctuation.
    let hunks = 0, inHunk = false;
    for (const [op, t] of ops) {
      if (op !== "=") { if (!inHunk) hunks++; inHunk = true; }
      else if (isWord(t) || /\{\w+\}/.test(t)) inHunk = false;
    }
    // A changed effect reads better as two whole sentences than as interleaved word edits.
    if (wordSim < 0.75 || hunks > 3) return wholeLines(a, b);
    let out = "", del = "", ins = "";
    const flush = () => { if (del) out += `<del>${rich(del)}</del>`; if (ins) out += `<ins>${rich(ins)}</ins>`; del = ins = ""; };
    for (const [op, t] of ops) {
      if (op === "=") { flush(); out += rich(t); } else if (op === "+") ins += t; else del += t;
    }
    flush();
    return out;
  }
  // Chinese parts carry class "cn" and are hidden by CSS unless the 中文 toggle is on.
  const isCnField = f => f.field.includes("(CN)");
  const sameSet = (a, b) => String(a).split(", ").sort().join() === String(b).split(", ").sort().join();
  const fieldDiffs = fields => fields
    // A re-ordered placeholder list means nothing to a reader; skip it.
    .filter(f => !(f.field === "Hidden values" && sameSet(f.old, f.new)))
    .map(f => {
      const body = f.field === "Hidden values" ? wholeLines(f.old || "none", f.new || "none") : diffHtml(f.old, f.new);
      return `<div class="diff${isCnField(f) ? " cn" : ""}"><div class="f">${esc(f.field)}</div>${body}</div>`;
    }).join("");
  const nameHtml = b => b.name_en
    ? `${esc(b.name_en)}${b.name_cn ? ` <small class="cn">${esc(b.name_cn)}</small>` : ""}`
    : b.name_cn ? `<span class="cn">${esc(b.name_cn)}</span><span class="cn-alt">(no English name) </span>` : "(no name)";
  // English description, or the Chinese one with a stand-in line for when Chinese is hidden.
  function descHtml(b, short = false) {
    const en = b.desc_en || (short ? b.short_en : "");
    if (en) return fill(en, b);
    if (b.desc_cn) return `<span class="cn">${fill(b.desc_cn, b, "cn")}</span><em class="cn-alt">No English description in the game files (turn on 中文 to see the original).</em>`;
    return "<em>No description in game files.</em>";
  }

  // ---------- Blessings page ----------
  const state = {
    q: "", group: "", tier: "", hero: "", variant: "", patch: "", scaling: "", sort: "tier", removed: false,
    showCn: store.get("bless.cn", "0") === "1", view: store.get("bless.view", "grid"), shown: PAGE,
    values: store.get("bless.values", "num"),
  };

  function initFilters() {
    const groups = [...new Set(D.blessings.map(b => b.group))].sort();
    const count = g => D.blessings.filter(b => !inactive(b) && (!g || b.group === g)).length;
    $("#group-chips").innerHTML = [["", "All"], ...groups.map(g => [g, groupLabel(g)])]
      .map(([g, l]) => `<button class="chip" data-group="${esc(g)}">${esc(l)}<b>${count(g)}</b></button>`).join("");
    const heroes = [...new Set(D.blessings.map(b => b.hero).filter(Boolean))].sort();
    $("#f-hero").insertAdjacentHTML("beforeend",
      `<option value="-">General (no hero)</option>` + heroes.map(h => `<option>${esc(h)}</option>`).join(""));
    $("#f-patch").insertAdjacentHTML("beforeend", [...patches].reverse().map(p =>
      `<option value="${esc(p.version)}">${esc(p.label)} (new or changed)</option>`).join(""));
    const live = D.blessings.filter(b => !inactive(b));
    const tierCount = t => live.filter(b => (b.tier || "") === t).length;
    $("#f-tier").innerHTML = `<option value="">All tiers</option>` +
      ["orange", "purple", "blue"].map(t => `<option value="${t}">${tierName(t)} · ${tierCount(t)}</option>`).join("") +
      `<option value="-">Unknown · ${tierCount("")}</option>`;
    $("#f-tier").addEventListener("change", e => update({ tier: e.target.value }));
    $("#current-patch").textContent = `Current: ${latest.label} patch`;

    $("#q").addEventListener("input", e => update({ q: e.target.value }));
    $("#group-chips").addEventListener("click", e => {
      const c = e.target.closest(".chip"); if (c) update({ group: c.dataset.group });
    });
    $("#f-hero").addEventListener("change", e => update({ hero: e.target.value }));
    $("#f-variant").addEventListener("change", e => update({ variant: e.target.value }));
    $("#f-patch").addEventListener("change", e => update({ patch: e.target.value }));
    $("#f-scaling").addEventListener("change", e => update({ scaling: e.target.value }));
    $("#f-sort").addEventListener("change", e => update({ sort: e.target.value }));
    $("#f-removed").addEventListener("change", e => update({ removed: e.target.checked }));
    $("#reset").addEventListener("click", () => update({ q: "", group: "", tier: "", hero: "", variant: "", patch: "", scaling: "", sort: "tier", removed: false }));
    $("[data-cn]").addEventListener("click", () => {
      store.set("bless.cn", state.showCn ? "0" : "1");
      update({ showCn: !state.showCn });
    });
    $$("[data-view]").forEach(b => b.addEventListener("click", () => { store.set("bless.view", b.dataset.view); update({ view: b.dataset.view }); }));
    $$("[data-values]").forEach(b => b.addEventListener("click", () => { store.set("bless.values", b.dataset.values); update({ values: b.dataset.values }); }));
    $("#more").addEventListener("click", () => { state.shown += PAGE; renderCards(); });
    $("#cards").addEventListener("click", e => {
      const c = e.target.closest("[data-id]"); if (c) location.hash = `#/blessing/${c.dataset.id}`;
    });
  }

  function update(patch) {
    Object.assign(state, patch, { shown: PAGE });
    $("#q").value = state.q;
    $("#f-tier").value = state.tier;
    $("#f-hero").value = state.hero;
    $("#f-variant").value = state.variant;
    $("#f-patch").value = state.patch;
    $("#f-scaling").value = state.scaling;
    $("#f-sort").value = state.sort;
    $("#f-removed").checked = state.removed;
    $$("#group-chips .chip").forEach(c => c.classList.toggle("on", c.dataset.group === state.group));
    document.documentElement.classList.toggle("hide-cn", !state.showCn);
    $("[data-cn]").classList.toggle("on", state.showCn);
    $("[data-cn] .cn-state").textContent = state.showCn ? "on" : "off";
    $$("[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === state.view));
    $$("[data-values]").forEach(b => b.classList.toggle("on", b.dataset.values === state.values));
    renderCards();
    if (typeof renderPatches === "function" && pstate) renderPatches();
  }

  function filtered() {
    const q = state.q.trim().toLowerCase();
    const inPatch = state.patch ? touchedIn(state.patch) : null;
    const list = D.blessings.filter(b =>
      (state.removed || !inactive(b)) &&
      (!state.group || b.group === state.group) &&
      (!state.tier || (state.tier === "-" ? !b.tier : b.tier === state.tier)) &&
      (!state.hero || (state.hero === "-" ? !b.hero : b.hero === state.hero)) &&
      (!state.variant || (state.variant === "base" ? !b.variant : !!b.variant)) &&
      (!inPatch || inPatch.has(b.key)) &&
      (!state.scaling || (b.scaling || []).includes(state.scaling)) &&
      (!q || [b.id, b.name_en, b.name_cn, b.desc_en, b.desc_cn, b.short_en, b.hero]
        .some(v => String(v || "").toLowerCase().includes(q))));
    const cmp = {
      id: (a, b) => a.base_id - b.base_id || a.variant.localeCompare(b.variant),
      name: (a, b) => a.name_en.localeCompare(b.name_en),
      hero: (a, b) => (a.hero || "~").localeCompare(b.hero || "~") || a.base_id - b.base_id,
      tier: (a, b) => (TIERS[a.tier]?.order ?? 9) - (TIERS[b.tier]?.order ?? 9) || a.base_id - b.base_id || a.variant.localeCompare(b.variant),
    }[state.sort];
    return list.sort(cmp);
  }

  const tierTag = b => b.tier ? `<span class="tag tier t-${b.tier}">${TIERS[b.tier].label}</span>`
    : `<span class="tag tier-unknown" title="Tier not known yet: fill it in data/tiers.csv">Tier ?</span>`;
  // What a blessing's own description says it scales with (only a few say anything).
  const SCALE = { amp: ["Spell Amp", "Its description says it's affected by Spell Amplification"],
                  cdr: ["CDR", "Its description says it scales with cooldown reduction"] };
  const scaleTags = b => (b.scaling || []).map(s =>
    `<span class="tag scale" title="${esc(SCALE[s][1])}">${esc(SCALE[s][0])}</span>`).join("");
  function badges(b) {
    let h = tierTag(b);
    if (b.hero) h += `<span class="tag hero">${esc(b.hero)}</span>`;
    h += scaleTags(b);
    if (b.pool_status) return h + `<span class="tag ${CHANGE[b.pool_status].cls}">${CHANGE[b.pool_status].label}</span>`;
    if (b.removed) return h + `<span class="tag del">Removed</span>`;
    const seen = new Set();
    (latestChange.get(b.key) || []).forEach(c => {
      if (seen.has(c.type)) return;
      seen.add(c.type);
      const m = CHANGE[c.type];
      h += `<span class="tag ${m.cls}" title="${esc(latest.label)} patch">${c.type === "tier" ? "→ " + esc(TIERS[c.to]?.label || c.to) : m.label}</span>`;
    });
    return h;
  }

  function renderCards() {
    const list = filtered();
    const box = $("#cards");
    box.className = `cards ${state.view}`;
    $("#count").textContent = `Showing ${Math.min(state.shown, list.length)} of ${list.length} blessings`;
    if (!list.length) { box.innerHTML = `<p class="empty">No blessings match these filters.</p>`; $("#more").hidden = true; return; }
    box.innerHTML = list.slice(0, state.shown).map(b => {
      return `<button class="card t-${b.tier || "none"}${b.removed ? " removed" : ""}" data-id="${esc(b.id)}">
        ${iconHtml(b)}
        <div class="card-body">
          <div class="card-meta"><span class="idtag">${esc(b.id)}</span>${badges(b)}</div>
          <h3>${nameHtml(b)}</h3>
          <p>${descHtml(b, true)}</p>
        </div></button>`;
    }).join("");
    $("#more").hidden = list.length <= state.shown;
  }

  // ---------- Detail dialog ----------
  const dlg = $("#detail");
  let returnHash = "#/blessings";

  function historyHtml(b) {
    const h = history.get(b.key) || [];
    if (!h.length) return `<p class="note">No recorded history.</p>`;
    return `<ol class="timeline">${[...h].reverse().map(e => {
      const when = `<div class="when">${esc(e.patch.label)} patch<small>${esc(e.patch.published)}</small></div>`;
      if (CHANGE[e.type]?.info) return `<li>${when}<p>${CHANGE[e.type].info}</p></li>`;
      if (e.type === "baseline") return `<li>${when}<p>First recorded version in this database (no earlier data to compare).</p></li>`;
      if (e.type === "added" && e.replaced) return `<li class="added">${when}<p>New blessing at this ID, replacing the previous one (crossed out).</p>${fieldDiffs(e.fields)}</li>`;
      if (e.type === "added") return `<li class="added">${when}<p>Blessing added.${e.official && e.patch.added_note ? ` <em>${esc(e.patch.added_note)}</em>` : ""}</p></li>`;
      if (e.type === "translation") return `<li>${when}<p>English text re-translated (the Chinese original didn't change).</p>${fieldDiffs(e.fields)}</li>`;
      if (e.type === "removed") return `<li class="removed">${when}<p>Blessing removed.</p></li>`;
      if (e.type === "tier") return `<li class="changed">${when}<p>Tier changed ${e.from ? "from " + esc(tierName(e.from)) + " " : ""}to <span class="tag tier t-${esc(e.to)}">${esc(tierName(e.to))}</span> (official notes).</p></li>`;
      if (e.type === "buff") return `<li class="added">${when}<p>Buffed · ${esc(e.note || "Exact numbers not published.")}</p></li>`;
      if (e.type === "nerf") return `<li class="removed">${when}<p>Nerfed · ${esc(e.note || "Exact numbers not published.")}</p></li>`;
      return `<li class="changed">${when}<p>${e.note ? esc(e.note) + " " : ""}${e.fields.length} field${e.fields.length > 1 ? "s" : ""} changed:</p>${fieldDiffs(e.fields)}</li>`;
    }).join("")}</ol>`;
  }

  function valuesTable(b, ph) {
    const known = ph.filter(p => b.values?.[p]).length;
    const rows = ph.map(p => {
      const v = b.values?.[p];
      const shown = !v ? `<span class="dim">unknown</span>`
        : typeof v === "object" ? `${esc(v.en)} <span class="dim cn">${esc(v.cn)}</span>` : esc(valueText(v));
      return `<tr><td><span class="ph">{${esc(p)}}</span></td><td>${shown}</td></tr>`;
    }).join("");
    const note = !known
      ? (D.values_source
        ? "The game fills these in from its server at runtime, and the community catalog has no numbers for this blessing. Read them from the in-game tooltip."
        : "The game fills these in from its server at runtime. Read them from the in-game tooltip.")
      : `Numbers from the ${esc(D.values_source)}. A range like 15–30 means the value is rolled at random when you get the blessing (reforging re-rolls it); a single number is fixed. Your exact roll shows in your in-game tooltip.` +
        (isStale(b) ? ` <b class="warn">This blessing changed after that date, so these numbers may be outdated.</b>` : "") +
        (known < ph.length ? " Values marked unknown aren't in the catalog's text." : "");
    return `<table class="values">${rows}</table><p class="note" style="margin-top:8px">${note}</p>`;
  }

  function openDetail(id) {
    const b = byId.get(id);
    if (!b) { location.hash = "#/blessings"; return; }
    const family = D.blessings.filter(x => x.base_id === b.base_id);
    const ph = b.placeholders ? b.placeholders.split(", ") : [];
    $("#d-body").className = `d-wrap t-${b.tier || "none"}`;
    $("#d-body").innerHTML = `
      <div class="d-head">
        ${iconHtml(b)}
        <div>
          <div class="card-meta"><span class="idtag">bless_${esc(b.id)}</span>${badges(b)}</div>
          <h2 id="d-name">${b.name_en ? esc(b.name_en) : `<span class="cn">${esc(b.name_cn)}</span><span class="cn-alt">(no English name)</span>`}</h2>
          <div class="cn">${esc(b.name_cn)}</div>
        </div>
        <button class="d-close" aria-label="Close">✕</button>
      </div>
      <div class="d-grid">
        <div class="stat tier-stat"${b.tier_source ? ` title="${esc(b.tier_source)}"` : ""}><span>Tier</span><b>${esc(tierName(b.tier))}</b></div>
        <div class="stat"><span>Type</span><b>${esc(groupLabel(b.group))}</b></div>
        <div class="stat" title="Only what the blessing's own description states; the game's Spell Amp flag lives on its server."><span>Scales with</span><b>${
          b.scaling?.length ? b.scaling.map(s => esc(SCALE[s][0])).join(", ") : `<span class="dim">Not stated</span>`}</b></div>
        <div class="stat"${b.hero_source === "auto" ? ` title="Auto-matched from ability names"` : ""}><span>Hero</span><b>${esc(b.hero || "—")}${b.hero_source === "auto" ? " <small>(guess)</small>" : ""}</b></div>
        <div class="stat"><span>Variant</span><b>${b.variant ? esc(b.variant.toUpperCase()) + " of " + b.base_id : "Base"}</b></div>
        <div class="stat"><span>First recorded</span><b>${esc(patchByVer.get(b.added_in)?.label || b.added_in)}</b></div>
      </div>
      ${b.pool_status ? `<p class="cn-note">${CHANGE[b.pool_status].info}</p>` : ""}
      ${(latestChange.get(b.key) || []).filter(c => c.note).map(c => `<p class="cn-note">${esc(latest.label)} · ${esc(c.note)}</p>`).join("")}
      <p class="note tier-note">${b.tier
        ? `Tier source: ${esc(b.tier_source || "data/tiers.csv")}`
        : "Tier unconfirmed. Check the in-game catalog for the current rarity."}</p>
      ${family.length > 1 ? `<div class="d-sec"><h4>Variants</h4><div class="family">${family.map(x =>
        `<a href="#/blessing/${esc(x.id)}" class="${x.id === b.id ? "on" : ""}">${esc(x.id)} · ${esc(x.name_en)}</a>`).join("")}</div></div>` : ""}
      <div class="d-sec"><h4>Description</h4><div class="d-text">${fill(b.desc_en, b) || "<em>No English description in game files.</em>"}</div></div>
      <div class="d-sec cn"><h4>Original Chinese</h4><div class="d-text" lang="zh">${fill(b.desc_cn, b, "cn") || "<em>—</em>"}</div></div>
      ${b.short_en ? `<div class="d-sec"><h4>Short description</h4><div class="d-text">${fill(b.short_en, b)}</div></div>` : ""}
      ${ph.length ? `<div class="d-sec"><h4>Hidden values</h4>${valuesTable(b, ph)}</div>` : ""}
      ${b.desc_ru ? `<div class="d-sec"><details><summary>Russian text</summary><div class="d-text" lang="ru" style="margin-top:8px">${fill(b.desc_ru, b)}</div></details></div>` : ""}
      <div class="d-sec"><h4>Patch history</h4>${historyHtml(b)}</div>`;
    $(".d-close", dlg).addEventListener("click", () => dlg.close());
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  }
  dlg.addEventListener("close", () => { if (location.hash.startsWith("#/blessing/")) location.hash = returnHash; });
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });

  // ---------- Patch notes page ----------
  const pstate = { q: "", type: "" };

  const SECTIONS = [
    ["added", "New blessings"], ["tier", "Tier changes"], ["buff", "Buffed"], ["nerf", "Nerfed"],
    ["changed", "Text changed"], ["out_of_pool", "Out of rotation"], ["unlisted", "Unconfirmed"], ["restored", "Back in rotation"], ["removed", "Removed blessings"], ["translation", "Translation updates"],
  ];

  function initPatches() {
    $("#patch-list").innerHTML = [...patches].reverse().map(p => {
      const n = new Set(realChanges(p).map(c => c.key)).size;
      return `<li><a href="#/patches/${esc(p.version)}">${esc(p.label)}<small>${n ? `${n} blessing${n === 1 ? "" : "s"} affected` : "First recorded"}</small></a></li>`;
    }).join("");
    const types = [["", "All"], ...SECTIONS.filter(([t]) => t !== "restored" || patches.some(p => p.changes.some(c => c.type === t))).map(([t]) => [t, CHANGE[t].label])];
    $("#change-chips").innerHTML = types.map(([t, l]) => `<button class="chip" data-type="${t}">${l}</button>`).join("");
    $("#change-chips").addEventListener("click", e => {
      const c = e.target.closest(".chip"); if (c) { pstate.type = c.dataset.type; renderPatches(); }
    });
    $("#pq").addEventListener("input", e => { pstate.q = e.target.value; renderPatches(); });
    $("#patch-notes").addEventListener("click", e => {
      const g = e.target.closest("[data-goto-group]");
      if (g) { update({ group: g.dataset.gotoGroup, patch: g.dataset.patch }); location.hash = "#/blessings"; return; }
      const c = e.target.closest("[data-id]"); if (c) location.hash = `#/blessing/${c.dataset.id}`;
    });
  }

  function changeItem(c) {
    const b = byKey.get(c.key);
    const sub = c.type === "changed" || c.type === "translation" || c.replaced ? fieldDiffs(c.fields)
      : c.type === "tier" ? `<p>Now <span class="tag tier t-${esc(c.to)}">${esc(tierName(c.to))}</span></p>`
      : c.type === "added" ? `<p>${descHtml(b)}</p>`
      : "";
    return `<div class="change t-${b.tier || "none"}" data-id="${esc(b.id)}">${iconHtml(b)}
      <div class="change-body"><div class="card-meta"><span class="idtag">${esc(b.id)}</span>${tierTag(b)}${b.hero ? `<span class="tag hero">${esc(b.hero)}</span>` : ""}</div>
      <h4>${nameHtml(b)}</h4>${sub}</div></div>`;
  }

  // Dota-style patch layout: "General blessings" first, then one section per hero
  // (portrait, attribute icon, name), each listing that hero's blessings and what changed.
  const ORDER = ["added", "tier", "buff", "nerf", "changed", "out_of_pool", "unlisted", "restored", "removed"];
  function entryBody(b, cs) {
    return cs.map(c => {
      if (CHANGE[c.type].info) return `<li>${CHANGE[c.type].info}</li>`;
      if (c.type === "tier") return `<li>${c.from ? esc(tierName(c.from)) + " →" : "Tier is now"} <span class="tag tier t-${esc(c.to)}">${esc(tierName(c.to))}</span></li>`;
      if (c.type === "buff") return `<li>${esc(c.note || "Buffed · Exact numbers not published.")}</li>`;
      if (c.type === "nerf") return `<li>${esc(c.note || "Nerfed · Exact numbers not published.")}</li>`;
      if (c.type === "removed") return `<li>Removed from the game</li>`;
      if (c.type === "added" && !c.replaced) return `<li class="plain">${c.effect ? esc(c.effect) : descHtml(b)}</li>`;
      // The short description mostly repeats the description (and was re-translated this
      // patch), so leave it out here; the blessing's own page still has the full diff.
      const fields = c.fields.filter(f => f.field !== "Short description");
      const englishShown = fields.some(f => !isCnField(f));
      return `<li class="plain">${c.replaced ? `<p class="dim">Replaces the blessing that used this ID before.</p>` : ""}${
        c.note ? `<p class="cn-note">${esc(c.note)}</p>` : ""}${cnNotes(c)}${englishShown ? "" : `<p class="dim cn-alt">Only the Chinese text changed; the game's English wasn't updated. Turn on Chinese to see it.</p>`}${fieldDiffs(fields)}</li>`;
    }).join("");
  }
  // English for Chinese lines the developer adds without updating the English text.
  const CN_PHRASES = [
    [/无法在初始福佑轮次中抽取/, "Can no longer be drawn in the first blessing round."],
    [/此福佑无法重铸/, "Can't be reforged."],
  ];
  function cnNotes(c) {
    const notes = [];
    const name = (c.fields || []).find(x => x.field === "Name (CN)");
    const digits = s => String(s).match(/\d+(\.\d+)?/g) || [];
    // e.g. 5秒真男人 -> 3秒真男人: same name, only the number differs.
    if (name && name.old.replace(/\d+(\.\d+)?/g, "#") === name.new.replace(/\d+(\.\d+)?/g, "#"))
      notes.push(`The number in its Chinese name changed: ${digits(name.old).join(", ")} → ${digits(name.new).join(", ")}.`);
    const f = (c.fields || []).find(x => x.field === "Description (CN)");
    if (f) CN_PHRASES.filter(([re]) => re.test(f.new) !== re.test(f.old))
      .forEach(([re, en]) => notes.push((re.test(f.new) ? "Now: " : "No longer: ") + en));
    return notes.map(n => `<p class="cn-note">${esc(n)}</p>`).join("");
  }
  function blessingEntry(b, cs) {
    const tags = [...new Set(cs.map(c => c.type))].sort((x, y) => ORDER.indexOf(x) - ORDER.indexOf(y))
      .map(t => `<span class="tag ${CHANGE[t].cls}">${CHANGE[t].label}</span>`).join("");
    return `<div class="pn-entry t-${b.tier || "none"}" data-id="${esc(b.id)}">
      ${iconHtml(b)}
      <div class="pn-body">
        <h4>${nameHtml(b)}</h4>
        <div class="card-meta"><span class="idtag">${esc(b.id)}</span>${tierTag(b)}${tags}</div>
        <ul>${entryBody(b, cs)}</ul>
      </div></div>`;
  }
  function heroHeader(key, name, n, unit = ["blessing", "blessings"]) {
    const h = D.heroes?.[key];
    const portrait = h ? `<img class="pn-portrait" src="${esc(h.img)}" alt="" loading="lazy">` : `<span class="pn-portrait blank"></span>`;
    const attr = h?.attr ? `<img class="pn-attr" src="heroes/attr_${esc(h.attr)}.webp" alt="${esc(h.attr)}" title="${esc(h.attr)}">` : "";
    return `<div class="pn-hero-head">${portrait}${attr}<h3>${esc(h?.name || name)}</h3><span class="dim">${n} ${unit[n === 1 ? 0 : 1]}</span></div>`;
  }
  function groupedChanges(p, match) {
    const byBless = new Map();
    p.changes.filter(c => c.type !== "translation" && match(c)).forEach(c => {
      (byBless.get(c.key) || byBless.set(c.key, []).get(c.key)).push(c);
    });
    const groups = new Map();
    byBless.forEach((cs, k) => {
      const b = byKey.get(k);
      // Non-hero blessings are grouped by their type (General 100xx, Item upgrades & grants 230xx ...).
      const g = b.hero_key ? "h:" + b.hero_key : (b.hero ? "n:" + b.hero : "g:" + b.group);
      (groups.get(g) || groups.set(g, []).get(g)).push([b, cs]);
    });
    const heroName = g => D.heroes?.[g.slice(2)]?.name || groups.get(g)[0][0].hero;
    const keys = [...groups.keys()].sort((a, b) =>
      a.startsWith("g:") !== b.startsWith("g:") ? (a.startsWith("g:") ? -1 : 1)
        : a.startsWith("g:") ? a.localeCompare(b) : heroName(a).localeCompare(heroName(b)));
    return keys.map(g => {
      const list = groups.get(g).sort((x, y) => x[0].base_id - y[0].base_id || x[0].variant.localeCompare(y[0].variant));
      const head = g.startsWith("g:")
        ? `<div class="pn-hero-head general"><h3>${esc(groupLabel(g.slice(2)))}</h3><span class="dim">${list.length} blessing${list.length === 1 ? "" : "s"}</span></div>`
        : heroHeader(g.slice(2), list[0][0].hero, list.length);
      return `<section class="pn-group">${head}${list.map(([b, cs]) => blessingEntry(b, cs)).join("")}</section>`;
    }).join("");
  }

  function renderPatches() {
    $$("#change-chips .chip").forEach(c => c.classList.toggle("on", c.dataset.type === pstate.type));
    const q = pstate.q.trim().toLowerCase();
    const match = c => {
      const b = byKey.get(c.key);
      return (!pstate.type || c.type === pstate.type) &&
        (!q || [b.id, b.name_en, b.name_cn, b.hero].some(v => String(v || "").toLowerCase().includes(q)));
    };
    $("#patch-notes").innerHTML = [...patches].reverse().map(p => {
      const count = t => p.changes.filter(c => c.type === t).length;
      const sums = SECTIONS.filter(([t]) => count(t))
        .map(([t]) => `<span class="tag ${CHANGE[t].cls}">${count(t)} ${CHANGE[t].label.toLowerCase()}</span>`).join("");
      const head = `<header><h2>${esc(p.label)} patch</h2><span class="pub">Published ${esc(p.published)}</span>
        ${p.details_url ? `<a href="patch-${esc(p.version)}.md" download>Download patch notes (.md)</a>` : ""}
        <div class="sums">${sums || `<span class="tag hero">${p.count} blessings</span>`}</div></header>`;
      const official = p.summary?.length ? `<div class="official">
          <h3>${p.details_url ? "Patch highlights" : p.source ? "Official notes" : "Game file comparison"}</h3>
          <ul>${p.summary.map(s => `<li>${esc(s)}</li>`).join("")}</ul>
          ${p.source ? `<p class="note">Source: <a href="${esc(p.source)}" target="_blank" rel="noopener">Steam change notes</a>${p.details_url ? ` · <a href="${esc(p.details_url)}" target="_blank" rel="noopener">Full announcement (Chinese)</a>` : ""}. ${esc(p.source_note || "")}</p>` : ""}
        </div>` : "";
      const grouped = groupedChanges(p, match);
      const trans = p.changes.filter(c => c.type === "translation" && match(c));
      const transHtml = !trans.length ? "" : pstate.type === "translation"
        ? `<h3><span class="tag neutral">${trans.length}</span>Translation updates</h3>${trans.map(changeItem).join("")}`
        // Hundreds of English-only rewordings: keep them folded away unless filtered for.
        : `<details class="fold"><summary><h3><span class="tag neutral">${trans.length}</span>Translation updates
            <small>English re-translations only; click to show</small></h3></summary>${trans.map(changeItem).join("")}</details>`;
      const body = grouped + transHtml;
      let baseline = "";
      if (p.baseline) {
        const groups = {};
        D.blessings.filter(b => baselineKeys.has(b.key)).forEach(b => groups[b.group] = (groups[b.group] || 0) + 1);
        baseline = `<h3>All ${p.count} blessings in this version</h3>
          <p class="note">This is the first version recorded in the database. Text changes are tracked automatically from the next update on.</p>
          <div class="baseline-grid">${Object.entries(groups).sort().map(([g, n]) =>
            `<button data-goto-group="${esc(g)}" data-patch=""><b>${n}</b><span>${esc(groupLabel(g))}</span></button>`).join("")}</div>`;
      }
      const empty = p.changes.length && !body ? `<p class="note">No changes match the filter.</p>`
        : !p.changes.length && !p.baseline ? `<p class="note">No blessing text changed in this patch.</p>` : "";
      return `<article class="patch" id="patch-${esc(p.version)}">${head}${official}${body}${empty}${baseline}</article>`;
    }).join("");
  }

  // ---------- Routing ----------
  function route() {
    const h = location.hash || "#/blessings";
    const [, page, arg] = h.split("/");
    if (page === "blessing") {
      if ($$(".page").every(p => p.hidden)) show("blessings");
      openDetail(decodeURIComponent(arg || ""));
      return;
    }
    if (dlg.open) dlg.close();
    returnHash = h;
    show(["patches", "mechanics"].includes(page) ? page : "blessings");
    if (page === "patches" && arg) requestAnimationFrame(() => document.getElementById(`patch-${arg}`)?.scrollIntoView({ behavior: "smooth" }));
  }
  const TITLES = { patches: "Patch Notes · ", mechanics: "Mechanics · " };
  function show(page) {
    $$(".page").forEach(p => { p.hidden = p.id !== `page-${page}`; });
    $$(".tabs a").forEach(a => a.classList.toggle("on", a.dataset.page === page));
    document.title = (TITLES[page] || "") + "Bless ARAM Database";
  }

  // ---------- Mechanics page ----------
  function renderMechanics() {
    const stated = D.blessings.filter(b => !inactive(b) && b.scaling?.length);
    const all = D.amp_factor || [];
    const amp = all.filter(a => a.factor != null && a.factor < 1);      // limited Spell Amp
    const full = all.filter(a => a.factor === 1);                         // full Spell Amp despite the preview
    const other = all.filter(a => a.factor == null);                      // special notes
    const items = amp.filter(a => a.kind === "item");
    const heroName = k => D.heroes?.[k]?.name || k;
    const abilityRow = a => {
      const icon = a.icon || (a.hero && D.heroes?.[a.hero]?.img) || "";
      const what = a.factor == null ? esc(a.note)
        : a.factor === 1 ? esc(a.note) : `Gets ${Math.round(a.factor * 100)}% of your Spell Amp`;
      return `<div class="mech-row">${icon ? `<img class="mech-icon" src="${esc(icon)}" alt="" loading="lazy">` : `<span class="mech-icon blank"></span>`}
        <div><b>${esc(a.name)}</b>${a.hero && a.factor !== 0.3 ? ` <span class="tag hero">${esc(heroName(a.hero))}</span>` : ""}${a.custom ? ` <span class="tag neutral">Bless ARAM item</span>` : ""}
        <div class="dim">${what}</div></div></div>`;
    };
    const byHero = new Map();
    amp.filter(a => a.kind !== "item").forEach(a => (byHero.get(a.hero) || byHero.set(a.hero, []).get(a.hero)).push(a));
    const heroSections = [...byHero.keys()].sort((x, y) => heroName(x).localeCompare(heroName(y))).map(k =>
      `<section class="pn-group">${heroHeader(k, heroName(k), byHero.get(k).length, ["ability", "abilities"])}
        ${byHero.get(k).map(abilityRow).join("")}</section>`).join("");
    $("#mechanics").innerHTML = `
      <article class="patch">
        <header><h2>What blessings scale with</h2></header>
        <p class="note">The game's tooltip can show each blessing's <b>Spell Amp</b>, <b>Spell Lifesteal</b> and
        <b>Dispellable</b> settings in grey at the bottom, but those come from the developer's server, so they aren't in the
        game files. Look for them on a blessing's tooltip in game or in the codex.</p>
        <p class="note">Only these blessings say it in their own description. <b>No</b> description mentions the AOE bonus.
        Hero-ability blessings boost real Dota abilities, which probably follow Dota's normal rules for Spell Amp, cooldown
        reduction and AOE (except the abilities below); that's an inference, not something the game states.</p>
        <div class="mech-blessings">${stated.map(b => `<div class="pn-entry t-${b.tier || "none"}" data-id="${esc(b.id)}">
          ${iconHtml(b)}<div class="pn-body"><h4>${nameHtml(b)}</h4>
          <div class="card-meta"><span class="idtag">${esc(b.id)}</span>${tierTag(b)}${scaleTags(b)}</div>
          <ul><li class="plain">${descHtml(b)}</li></ul></div></div>`).join("")}</div>
      </article>
      <article class="patch">
        <header><h2>Spell Amp limited in this mode</h2><span class="pub">${amp.length} abilities and items</span></header>
        <p class="note">These only get part of your Spell Amplification in Bless ARAM, as their in-game tooltips say
        (read from the mode's tooltip text).</p>
        <section class="pn-group"><div class="pn-hero-head general"><h3>Items</h3><span class="dim">${items.length} items</span></div>
          ${items.map(abilityRow).join("")}</section>
        ${heroSections}
      </article>
      ${full.length || other.length ? `<article class="patch">
        <header><h2>Other Spell Amp notes</h2></header>
        <p class="note">From the same tooltip text.</p>
        ${full.length ? `<section class="pn-group"><div class="pn-hero-head general"><h3>Full Spell Amp</h3><span class="dim">${full.length} abilities</span></div>
          ${full.map(abilityRow).join("")}</section>` : ""}
        ${other.length ? `<section class="pn-group"><div class="pn-hero-head general"><h3>Special cases</h3></div>
          ${other.map(abilityRow).join("")}</section>` : ""}
      </article>` : ""}`;
    $("#mechanics").addEventListener("click", e => {
      const c = e.target.closest("[data-id]"); if (c) location.hash = `#/blessing/${c.dataset.id}`;
    });
  }

  $("#theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    store.set("bless.theme", next);
  });

  // No numbers imported (e.g. the public build): the 123 / {x} switch has nothing to switch.
  if (!D.values_source) $('[aria-label="Hidden values"]').hidden = true;

  initFilters();
  initPatches();
  update({});
  renderPatches();
  renderMechanics();
  window.addEventListener("hashchange", route);
  route();
})();
