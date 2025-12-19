function esc(s){
  return String(s ?? "")
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;");
}

function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }

function hashString(s){
  // 軽量で十分（セキュリティ用途じゃない）
  s = String(s ?? "");
  let h = 2166136261;
  for (let i=0;i<s.length;i++){
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function styleDeclsToCss(decls){
  if (!decls) return "";
  const out = [];
  for (const [k,v] of Object.entries(decls)){
    const key = String(k||"").trim();
    const val = String(v??"").trim();
    if (!key || !val) continue;
    out.push(`${key}: ${val};`);
  }
  return out.join(" ");
}

function compileCustomCss(vttCss){
  const lines = [];

  // ベース（強めアニメ・YouTube寄せ）
  lines.push(`
.sub-layer{
  position:absolute; inset:0;
  pointer-events:none;
  user-select:none;
  contain: layout style paint;
  --sub-font-size: 26px;
  --sub-line-height: 1.25;
  --sub-safe-x: 4.5%;
  --sub-safe-y: 3.0%;
  --sub-z: 20;
  --sub-stack-gap: 0.92em;
  --sub-enter-ms: 160ms;
  --sub-exit-ms: 110ms;
  --sub-kara-ms: 120ms;
}
.sub-layer .sub-cue{
  position:absolute;
  z-index: var(--sub-z);
  max-width: calc(100% - (var(--sub-safe-x) * 2));
  color: #fff;
  font-size: var(--sub-font-size);
  line-height: var(--sub-line-height);
  font-weight: 650;
  text-rendering: geometricPrecision;
  -webkit-font-smoothing: antialiased;
  text-shadow: 0 2px 6px rgba(0,0,0,0.65), 0 0 2px rgba(0,0,0,0.92);
  filter: drop-shadow(0 2px 10px rgba(0,0,0,0.25));
  will-change: transform, opacity, filter;
  transform-origin: 50% 100%;
  white-space: pre-wrap;        /* ★固まり防止（スペース・改行保持） */
  overflow-wrap: anywhere;
}
.sub-layer .sub-text{
  display:inline;               /* ★固まり防止（インライン維持） */
  white-space: pre-wrap;
}
.sub-layer .c{ display:inline; } /* <c> をブロック化しない */
.sub-layer ruby{ ruby-position: over; }
.sub-layer rt{ font-size: 0.55em; opacity: 0.92; }

.sub-layer .sub-cue.sub-enter{
  animation: subEnter var(--sub-enter-ms) cubic-bezier(.16,.9,.2,1) both;
}
.sub-layer .sub-cue.sub-exit{
  animation: subExit var(--sub-exit-ms) cubic-bezier(.3,.0,.7,1) both;
}
.sub-layer .sub-cue.sub-kara{
  animation: subKara var(--sub-kara-ms) cubic-bezier(.15,.85,.2,1) both;
}
.sub-layer .sub-cue.sub-pulse::after{
  content:"";
  position:absolute;
  inset:-0.65em -1.0em;
  border-radius: 999px;
  background: radial-gradient(closest-side, rgba(255,255,255,0.20), rgba(255,255,255,0.00) 70%);
  mix-blend-mode: screen;
  opacity: 0;
  animation: subGlow 220ms ease-out both;
  pointer-events:none;
}

@keyframes subEnter{
  0%{ opacity:0; transform: translate3d(var(--tx,0), calc(var(--ty,0) + 10px), 0) scale(0.975); filter: blur(1.3px) drop-shadow(0 2px 10px rgba(0,0,0,0.2)); }
  100%{ opacity:1; transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(1); filter: blur(0px) drop-shadow(0 2px 10px rgba(0,0,0,0.25)); }
}
@keyframes subExit{
  0%{ opacity:1; transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(1); }
  100%{ opacity:0; transform: translate3d(var(--tx,0), calc(var(--ty,0) + 7px), 0) scale(0.985); }
}
@keyframes subKara{
  0%{ transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(1); filter: drop-shadow(0 2px 10px rgba(0,0,0,0.25)); }
  60%{ transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(1.02); filter: drop-shadow(0 3px 14px rgba(0,0,0,0.35)); }
  100%{ transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(1); filter: drop-shadow(0 2px 10px rgba(0,0,0,0.25)); }
}
@keyframes subGlow{
  0%{ opacity:0; transform: scale(0.90); }
  35%{ opacity:1; transform: scale(1.00); }
  100%{ opacity:0; transform: scale(1.08); }
}
  `.trim());

  // VTTの ::cue 相当
  if (vttCss?.cueBaseDecls){
    lines.push(`.sub-layer .sub-cue{ ${styleDeclsToCss(vttCss.cueBaseDecls)} }`);
  }

  // VTTの class rules（::cue(.x.y)）を span に当てる
  if (Array.isArray(vttCss?.classRules)){
    for (const rule of vttCss.classRules){
      const cls = rule?.classes || [];
      const decls = rule?.decls || null;
      if (!cls.length || !decls) continue;
      // <c.class> を .c.class で表現
      lines.push(`.sub-layer .c.${cls.join(".")}{ ${styleDeclsToCss(decls)} }`);
    }
  }

  // cue id rules
  if (vttCss?.idRules){
    for (const [id, decls] of Object.entries(vttCss.idRules)){
      if (!id || !decls) continue;
      lines.push(`.sub-layer .sub-cue[data-cue-id="${esc(id)}"]{ ${styleDeclsToCss(decls)} }`);
    }
  }

  // voice rules
  if (vttCss?.voiceRules){
    for (const [voice, decls] of Object.entries(vttCss.voiceRules)){
      if (!voice || !decls) continue;
      lines.push(`.sub-layer .sub-cue[data-voice="${esc(voice)}"]{ ${styleDeclsToCss(decls)} }`);
    }
  }

  // lang rules（ざっくり）
  if (vttCss?.langRules){
    for (const [lang, decls] of Object.entries(vttCss.langRules)){
      if (!lang || !decls) continue;
      lines.push(`.sub-layer .sub-cue[data-lang="${esc(lang)}"]{ ${styleDeclsToCss(decls)} }`);
    }
  }

  return lines.join("\n");
}

function buildRunsFragment(runs){
  const frag = document.createDocumentFragment();
  if (!Array.isArray(runs) || !runs.length) return frag;

  const pushTextWithBreaks = (parent, text) => {
    const s = String(text ?? "");
    if (!s.includes("\n")){
      parent.appendChild(document.createTextNode(s));
      return;
    }
    const parts = s.split("\n");
    for (let i=0;i<parts.length;i++){
      if (i) parent.appendChild(document.createElement("br"));
      parent.appendChild(document.createTextNode(parts[i]));
    }
  };

  for (const r of runs){
    if (!r) continue;
    const st = r.style || {};
    const classes = Array.isArray(st.classes) ? st.classes.filter(Boolean) : [];
    const bold = !!st.bold;
    const italic = !!st.italic;
    const underline = !!st.underline;

    let node = null;

    if (r.type === "ruby"){
      const ruby = document.createElement("ruby");
      const base = document.createTextNode(String(r.base ?? ""));
      const rt = document.createElement("rt");
      rt.textContent = String(r.rt ?? "");
      ruby.appendChild(base);
      ruby.appendChild(rt);
      node = ruby;
    } else {
      const span = document.createElement("span");
      span.className = ["c", ...classes].join(" ").trim();
      if (bold) span.style.fontWeight = "800";
      if (italic) span.style.fontStyle = "italic";
      if (underline) span.style.textDecoration = "underline";
      pushTextWithBreaks(span, r.text ?? "");
      node = span;
    }

    frag.appendChild(node);
  }

  return frag;
}

function parseSettings(settings){
  const s = settings || {};
  // できる範囲で統一的に読む
  const line = s.line || null;            // {unit:"%", value:71} / {unit:"line", value:-1} / auto
  const position = s.position || null;    // {value:77, align:"start"} など
  const size = (s.size != null && Number.isFinite(Number(s.size))) ? Number(s.size) : null;
  const align = s.align || null;
  const lineAlign = s.lineAlign || null;
  const vertical = s.vertical || null;
  const region = s.region || null;

  return { line, position, size, align, lineAlign, vertical, region };
}

function computeTransformAlign(align){
  const a = String(align || "center");
  if (a === "start" || a === "left") return "0%";
  if (a === "end" || a === "right") return "-100%";
  return "-50%";
}

function computeTransformLineAlign(lineAlign){
  const a = String(lineAlign || "end");
  if (a === "start") return "0%";
  if (a === "center") return "-50%";
  return "-100%";
}

function isShortCue(cue){
  const a = Number(cue?.start);
  const b = Number(cue?.end);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return (b - a) <= 0.22;
}

export function createHtmlSubtitleRenderer(overlayEl, videoEl){
  const root = overlayEl;
  root.classList.add("sub-layer");
  root.style.position = root.style.position || "absolute";
  root.style.inset = root.style.inset || "0";
  root.style.pointerEvents = "none";

  const styleEl = document.createElement("style");
  styleEl.setAttribute("data-sub-custom-style", "1");
  document.head.appendChild(styleEl);

  const cueMap = new Map();     // key -> entry
  const regionMap = new Map();  // id -> region element

  let ctx = { vttCss: null, vttRegions: null };
  let userPos = { v: null, h: null };

  function rebuildCss(){
    styleEl.textContent = compileCustomCss(ctx.vttCss);
  }

  function ensureRegionContainers(){
    // 最低限：region要素を作る（scroll:up は renderer 内でスタック処理）
    const regions = ctx.vttRegions || null;
    const ids = regions ? Object.keys(regions) : [];

    // remove old
    for (const [id, el] of regionMap){
      if (!ids.includes(id)){
        try{ el.remove(); }catch{}
        regionMap.delete(id);
      }
    }

    // add/update
    for (const id of ids){
      const def = regions[id];
      if (!def) continue;

      let el = regionMap.get(id);
      if (!el){
        el = document.createElement("div");
        el.className = "sub-region";
        el.dataset.regionId = id;
        el.style.position = "absolute";
        el.style.pointerEvents = "none";
        el.style.overflow = "hidden";
        el.style.display = "flex";
        el.style.flexDirection = "column";
        el.style.justifyContent = "flex-end";
        el.style.gap = "0.18em";
        root.appendChild(el);
        regionMap.set(id, el);
      }

      // 超ざっくり region 位置（viewportanchor を % として扱う）
      const vx = def.viewportanchor?.x ?? 50;
      const vy = def.viewportanchor?.y ?? 90;
      const rx = def.regionanchor?.x ?? 50;
      const ry = def.regionanchor?.y ?? 100;
      const w = def.width ?? 100;

      el.style.left = `${clamp(vx,0,100)}%`;
      el.style.top = `${clamp(vy,0,100)}%`;
      el.style.width = `${clamp(w, 1, 100)}%`;
      el.style.transform = `translate(${-clamp(rx,0,100)}%, ${-clamp(ry,0,100)}%)`;

      // scroll:up のヒントだけ持つ（実処理はcue側で）
      el.dataset.scroll = def.scroll || "";
      el.dataset.lines = (def.lines != null) ? String(def.lines) : "";
    }
  }

  function setContext(next){
    ctx = {
      vttCss: next?.vttCss || null,
      vttRegions: next?.vttRegions || null
    };
    rebuildCss();
    ensureRegionContainers();
  }

  function setUserPosition(v, h){
    userPos.v = (v == null) ? null : clamp(Number(v), 0, 100);
    userPos.h = (h == null) ? null : clamp(Number(h), 0, 100);
  }

  function getContainerForCue(cue){
    const regionId = cue?.region || cue?.settings?.region || null;
    if (regionId && regionMap.has(String(regionId))){
      return regionMap.get(String(regionId));
    }
    return root;
  }

  function computeLayout(cue, stackIndex){
    const { line, position, size, align, lineAlign, vertical } = parseSettings(cue?.settings);

    // default
    let x = (userPos.h != null) ? userPos.h : 50;
    let y = (userPos.v != null) ? userPos.v : 92;

    // position (%)
    if (position && Number.isFinite(position.value)){
      x = clamp(position.value, 0, 100);
    }

    // line (%)
    if (line && line.unit === "%" && Number.isFinite(line.value)){
      y = clamp(line.value, 0, 100);
    }

    // snap-to-lines (数値) は「下から」寄せ（ざっくり）
    if (line && line.unit === "line" && Number.isFinite(line.value)){
      const n = Math.round(line.value);
      // -1 が一番下、-2 がその上… を想定
      const base = 94;
      y = clamp(base - (Math.max(0, Math.abs(n) - 1) * 5.0), 0, 100);
    }

    const a = align || position?.align || "center";
    const la = lineAlign || "end";

    const tx = computeTransformAlign(a);
    const ty = computeTransformLineAlign(la);

    // stacking（同じ座標に複数cueが来た時の“束”防止）
    const stack = Number.isFinite(stackIndex) ? stackIndex : 0;
    const stackShift = (stack > 0) ? `calc(${stack} * var(--sub-stack-gap) * -1)` : "0px";

    let writing = "";
    if (vertical === "rl") writing = "vertical-rl";
    if (vertical === "lr") writing = "vertical-lr";

    const width = (size != null) ? clamp(size, 1, 100) : null;

    return { x, y, tx, ty, stackShift, width, textAlign: (a==="start"||a==="left")?"left":(a==="end"||a==="right")?"right":"center", writing };
  }

  function setCueContent(entry, cue, now){
    // cue の中身が同じなら何もしない（無駄更新＝固まり要因）
    const runs = cue?.runs;
    const plain = (cue?.text ?? cue?.plain ?? "").toString();
    const hash = Array.isArray(runs)
      ? hashString(JSON.stringify(runs))
      : hashString(plain);

    if (entry.hash === hash) return;

    const prevLen = entry.lastPlainLen ?? 0;
    const nextLen = plain.length;

    entry.hash = hash;
    entry.lastPlainLen = nextLen;

    // 中身を作り直す（同じDOMに上書き）
    entry.textEl.replaceChildren();
    if (Array.isArray(runs) && runs.length){
      entry.textEl.appendChild(buildRunsFragment(runs));
    } else {
      entry.textEl.textContent = plain;
    }

    // カラオケ更新っぽい時は強めアニメ
    const isKara = (nextLen > prevLen) && (now - entry.lastKaraAt > 40);
    if (isKara && !isShortCue(cue)){
      entry.lastKaraAt = now;
      entry.el.classList.remove("sub-kara");
      void entry.el.offsetWidth;
      entry.el.classList.add("sub-kara");
      entry.el.classList.add("sub-pulse");
      setTimeout(() => entry.el.classList.remove("sub-pulse"), 230);
    }
  }

  function upsertCue(key, cue, now, stackIndex){
    // “同じkeyは必ず1要素” (束防止の最重要ルール)
    let entry = cueMap.get(key);

    const container = getContainerForCue(cue);
    const isNew = !entry;

    if (!entry){
      const el = document.createElement("div");
      el.className = "sub-cue sub-enter";
      el.dataset.key = key;

      const textEl = document.createElement("span");
      textEl.className = "sub-text";
      el.appendChild(textEl);

      container.appendChild(el);

      entry = {
        el,
        textEl,
        container,
        hash: "",
        lastPlainLen: 0,
        lastSeenAt: now,
        lastKaraAt: 0,
        start: cue?.start ?? NaN,
        end: cue?.end ?? NaN
      };
      cueMap.set(key, entry);

      // enter アニメを1回で終わらせる
      setTimeout(() => el.classList.remove("sub-enter"), 220);
    } else {
      entry.lastSeenAt = now;
      entry.start = cue?.start ?? entry.start;
      entry.end = cue?.end ?? entry.end;

      if (entry.container !== container){
        try{ container.appendChild(entry.el); }catch{}
        entry.container = container;
      }
    }

    // cue meta
    if (cue?.cueId) entry.el.dataset.cueId = String(cue.cueId);
    if (cue?.voice) entry.el.dataset.voice = String(cue.voice);
    if (cue?.lang) entry.el.dataset.lang = String(cue.lang);

    // layout
    const lay = computeLayout(cue, stackIndex);

    entry.el.style.left = `${lay.x}%`;
    entry.el.style.top  = `${lay.y}%`;
    entry.el.style.textAlign = lay.textAlign;

    if (lay.width != null){
      entry.el.style.width = `${lay.width}%`;
    } else {
      entry.el.style.width = "auto";
    }

    if (lay.writing){
      entry.el.style.writingMode = lay.writing;
    } else {
      entry.el.style.writingMode = "";
    }

    // transform: base + stacking
    entry.el.style.setProperty("--tx", lay.tx);
    entry.el.style.setProperty("--ty", lay.ty);
    entry.el.style.transform = `translate3d(${lay.tx}, calc(${lay.ty} + ${lay.stackShift}), 0)`;

    // content
    setCueContent(entry, cue, now);

    if (isNew){
      // 最初の表示で変な束が出ないように初期ハッシュは確実に反映済み
    }
  }

  function removeCue(key, now){
    const entry = cueMap.get(key);
    if (!entry) return;

    const short = isShortCue({ start: entry.start, end: entry.end });

    // “極短”はフェード無しで即消す（束＆残像対策）
    if (short || (now - entry.lastSeenAt) < 70){
      try{ entry.el.remove(); }catch{}
      cueMap.delete(key);
      return;
    }

    entry.el.classList.remove("sub-exit");
    void entry.el.offsetWidth;
    entry.el.classList.add("sub-exit");

    setTimeout(() => {
      // まだ残ってたら消す
      if (cueMap.get(key) === entry){
        try{ entry.el.remove(); }catch{}
        cueMap.delete(key);
      }
    }, 140);
  }

  function setCues(cues){
    const now = performance.now();

    // 同一keyが複数来たら “最後の1つだけ” 採用（束の直接原因を遮断）
    const uniq = new Map();
    for (const c of (cues || [])){
      if (!c) continue;
      const key = String(c.key ?? "");
      if (!key) continue;
      uniq.set(key, c);
    }

    // stacking: 同一座標に集まったら上へずらす
    const groups = new Map(); // groupKey -> [key...]
    const tempLayouts = new Map(); // key -> {x,y,align,lineAlign,region}
    for (const [key, cue] of uniq){
      const s = parseSettings(cue?.settings);
      const x = (s.position && Number.isFinite(s.position.value)) ? clamp(s.position.value,0,100) : (userPos.h!=null?userPos.h:50);
      let y = (s.line && s.line.unit==="%" && Number.isFinite(s.line.value)) ? clamp(s.line.value,0,100) : (userPos.v!=null?userPos.v:92);
      if (s.line && s.line.unit==="line" && Number.isFinite(s.line.value)){
        const n = Math.round(s.line.value);
        const base = 94;
        y = clamp(base - (Math.max(0, Math.abs(n) - 1) * 5.0), 0, 100);
      }
      const region = cue?.region || s.region || "";
      const a = s.align || s.position?.align || "center";
      const la = s.lineAlign || "end";
      const gk = `${region}|${Math.round(x*10)/10}|${Math.round(y*10)/10}|${a}|${la}|${s.vertical||""}`;
      tempLayouts.set(key, { gk });
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(key);
    }

    const stackIndexByKey = new Map();
    for (const [gk, keys] of groups){
      // “後に来るほど上へ” にしたいので、表示順そのままに index 付与
      keys.forEach((k, i) => stackIndexByKey.set(k, i));
    }

    // upsert
    for (const [key, cue] of uniq){
      upsertCue(key, cue, now, stackIndexByKey.get(key) || 0);
    }

    // remove old
    for (const [key] of cueMap){
      if (!uniq.has(key)){
        removeCue(key, now);
      }
    }
  }

  function clear(){
    for (const [key] of cueMap){
      removeCue(key, performance.now());
    }
    cueMap.clear();
  }

  function destroy(){
    clear();
    for (const [id, el] of regionMap){
      try{ el.remove(); }catch{}
      regionMap.delete(id);
    }
    try{ styleEl.remove(); }catch{}
  }

  // init
  rebuildCss();
  ensureRegionContainers();

  return {
    setContext,
    setUserPosition,
    setCues,
    clear,
    destroy
  };
}
