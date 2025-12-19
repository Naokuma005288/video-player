import { createHtmlSubtitleRenderer } from "./renderer_html.js";

/* =========================
   worker / utils
========================= */
function makeWorker(){
  try{
    return new Worker(new URL("./parser.worker.js", import.meta.url), { type: "module" });
  }catch{
    return new Worker(new URL("./parser.worker.js", import.meta.url));
  }
}

function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }

function findLastStartLE(startTimes, t){
  let lo = 0;
  let hi = startTimes.length - 1;
  let ans = -1;
  while (lo <= hi){
    const mid = (lo + hi) >> 1;
    if (startTimes[mid] <= t){
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function uid(){
  return Math.random().toString(36).slice(2,10) + Date.now().toString(36).slice(-4);
}

function formatVTTTime(sec){
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const whole = Math.floor(sec);
  const ms = Math.round((sec - whole) * 1000);

  const hh = Math.floor(whole / 3600);
  const mm = Math.floor((whole % 3600) / 60);
  const ss = whole % 60;

  const HH = String(hh).padStart(2,"0");
  const MM = String(mm).padStart(2,"0");
  const SS = String(ss).padStart(2,"0");
  const MS = String(ms).padStart(3,"0");
  return `${HH}:${MM}:${SS}.${MS}`;
}

function parseVttTimeToSec(s){
  const t = (s || "").trim().replace(",", ".");
  const [main, msPart = "0"] = t.split(".");
  const parts = main.split(":").map(x => x.trim());
  let h = 0, m = 0, sec = 0;

  if (parts.length === 3){
    h = Number(parts[0]); m = Number(parts[1]); sec = Number(parts[2]);
  } else if (parts.length === 2){
    m = Number(parts[0]); sec = Number(parts[1]);
  } else {
    sec = Number(parts[0]);
  }

  const ms = Number((msPart + "000").slice(0,3));
  const total = h*3600 + m*60 + sec + (ms/1000);
  return Number.isFinite(total) ? total : NaN;
}

/* =========================
   cue selection (custom)
========================= */
function pickSegment(cue, tAdj){
  const segs = cue?.segments;
  if (!Array.isArray(segs) || !segs.length) return cue;

  let lo = 0, hi = segs.length - 1, ans = -1;
  while (lo <= hi){
    const mid = (lo + hi) >> 1;
    if (segs[mid].at <= tAdj){ ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (ans < 0) return cue;

  const s = segs[ans];
  return {
    ...cue,
    runs: s.runs,
    text: s.plain,
    plain: cue.plain
  };
}

function nextInternalSegmentBoundary(cue, tAdj){
  const segs = cue?.segments;
  if (!Array.isArray(segs) || segs.length < 2) return null;
  for (let i = 0; i < segs.length; i++){
    const at = segs[i].at;
    if (at > tAdj) return at;
  }
  return null;
}

/** 完全重複判定（YouTube由来の同一行2回対策） */
function fingerprintKeyFor(c){
  const id = (c.cueId || c.id || "").toString();
  const start = c.start ?? 0;
  const end = c.end ?? 0;
  const region = (c.settings?.region || c.region || "").toString();
  const st = (c.settingsRaw || "").toString();
  const plain = (c.text ?? c.plain ?? "").toString();
  return `${id}|${start}|${end}|${region}|${st}|${plain}`;
}

/**
 * “同一スロット”キー：
 * line/position/size/region などが指定されるなら同じDOMに上書きして高速化。
 */
function renderSlotKeyFor(c){
  const region = (c.settings?.region || c.region || "").toString();
  const raw = (c.settingsRaw || "").toString().trim();
  const cueId = (c.cueId || c.id || "").toString();

  const hasExplicit =
    raw.includes("line:") ||
    raw.includes("position:") ||
    raw.includes("size:") ||
    raw.includes("region:") ||
    raw.includes("vertical:") ||
    raw.includes("align:");

  if (hasExplicit || region){
    return `SLOT|${region}|${raw}|${cueId}`;
  }

  const start = c.start ?? 0;
  const end = c.end ?? 0;
  const plain = (c.text ?? c.plain ?? "").toString();
  return `UNIQ|${cueId}|${start}|${end}|${region}|${raw}|${plain}`;
}

/* =========================
   Native++ (YouTube-like)
========================= */
function escapeCssString(s){
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function declsToCssText(decls){
  if (!decls) return "";
  const parts = [];
  for (const [k, v] of Object.entries(decls)){
    const key = String(k || "").trim();
    const val = String(v ?? "").trim();
    if (!key || !val) continue;
    parts.push(`${key}: ${val};`);
  }
  return parts.join(" ");
}

function compileVttStyleBlockFromMeta(cssCtx, extraClassRules){
  const lines = [];
  lines.push(`::cue { text-shadow: 0 2px 6px rgba(0,0,0,0.65), 0 0 2px rgba(0,0,0,0.9); background-color: rgba(0,0,0,0); }`);

  if (cssCtx?.cueBaseDecls){
    lines.push(`::cue { ${declsToCssText(cssCtx.cueBaseDecls)} }`);
  }
  if (cssCtx?.cueRegionBaseDecls){
    lines.push(`::cue-region { ${declsToCssText(cssCtx.cueRegionBaseDecls)} }`);
  }

  if (cssCtx?.idRules){
    for (const [id, decls] of Object.entries(cssCtx.idRules)){
      if (!id || !decls) continue;
      lines.push(`::cue(#${id}) { ${declsToCssText(decls)} }`);
    }
  }

  if (Array.isArray(cssCtx?.classRules)){
    for (const rule of cssCtx.classRules){
      const cls = rule?.classes || [];
      const decls = rule?.decls || null;
      if (!cls.length || !decls) continue;
      lines.push(`::cue(.${cls.join(".")}) { ${declsToCssText(decls)} }`);
    }
  }

  if (cssCtx?.voiceRules){
    for (const [voice, decls] of Object.entries(cssCtx.voiceRules)){
      if (!voice || !decls) continue;
      lines.push(`::cue(v[voice="${escapeCssString(voice)}"]) { ${declsToCssText(decls)} }`);
    }
  }

  if (cssCtx?.langRules){
    for (const [lang, decls] of Object.entries(cssCtx.langRules)){
      if (!lang || !decls) continue;
      lines.push(`::cue(:lang(${lang})) { ${declsToCssText(decls)} }`);
    }
  }

  if (Array.isArray(extraClassRules)){
    for (const r of extraClassRules){
      if (!r?.selector || !r?.decls) continue;
      lines.push(`::cue(${r.selector}) { ${declsToCssText(r.decls)} }`);
    }
  }

  const body = lines.filter(Boolean).join("\n");
  if (!body.trim()) return "";
  return `STYLE\n${body}\n`;
}

function compilePageCueCssFromMeta(videoSelector, cssCtx, extraClassRules, yOffsetPx){
  const lines = [];
  lines.push(`${videoSelector}::cue { text-shadow: 0 2px 6px rgba(0,0,0,0.65), 0 0 2px rgba(0,0,0,0.9); background-color: rgba(0,0,0,0); }`);
  if (Number.isFinite(yOffsetPx) && Math.abs(yOffsetPx) > 0.1){
    lines.push(`${videoSelector}::cue { transform: translateY(${Math.round(yOffsetPx)}px); }`);
  }

  if (cssCtx?.cueBaseDecls){
    lines.push(`${videoSelector}::cue { ${declsToCssText(cssCtx.cueBaseDecls)} }`);
  }
  if (cssCtx?.cueRegionBaseDecls){
    lines.push(`${videoSelector}::cue-region { ${declsToCssText(cssCtx.cueRegionBaseDecls)} }`);
  }
  if (cssCtx?.idRules){
    for (const [id, decls] of Object.entries(cssCtx.idRules)){
      if (!id || !decls) continue;
      lines.push(`${videoSelector}::cue(#${id}) { ${declsToCssText(decls)} }`);
    }
  }
  if (Array.isArray(cssCtx?.classRules)){
    for (const rule of cssCtx.classRules){
      const cls = rule?.classes || [];
      const decls = rule?.decls || null;
      if (!cls.length || !decls) continue;
      lines.push(`${videoSelector}::cue(.${cls.join(".")}) { ${declsToCssText(decls)} }`);
    }
  }
  if (cssCtx?.voiceRules){
    for (const [voice, decls] of Object.entries(cssCtx.voiceRules)){
      if (!voice || !decls) continue;
      lines.push(`${videoSelector}::cue(v[voice="${escapeCssString(voice)}"]) { ${declsToCssText(decls)} }`);
    }
  }
  if (cssCtx?.langRules){
    for (const [lang, decls] of Object.entries(cssCtx.langRules)){
      if (!lang || !decls) continue;
      lines.push(`${videoSelector}::cue(:lang(${lang})) { ${declsToCssText(decls)} }`);
    }
  }

  if (Array.isArray(extraClassRules)){
    for (const r of extraClassRules){
      if (!r?.selector || !r?.decls) continue;
      lines.push(`${videoSelector}::cue(${r.selector}) { ${declsToCssText(r.decls)} }`);
    }
  }

  return lines.join("\n");
}

function escapeVttText(s){
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function runsToVttCueText(runs){
  if (!Array.isArray(runs) || !runs.length) return "";

  let out = "";
  for (const r of runs){
    if (!r) continue;

    const st = r.style || {};
    const classes = Array.isArray(st.classes) ? st.classes.filter(Boolean) : [];
    const bold = !!st.bold;
    const italic = !!st.italic;
    const underline = !!st.underline;
    const lang = st.lang ? String(st.lang) : null;

    let open = "";
    let close = "";

    if (lang){
      open += `<lang ${escapeVttText(lang)}>`;
      close = `</lang>` + close;
    }

    if (classes.length){
      open += `<c.${classes.map(c => escapeVttText(c)).join(".")}>`;
      close = `</c>` + close;
    }

    if (bold){ open += `<b>`; close = `</b>` + close; }
    if (italic){ open += `<i>`; close = `</i>` + close; }
    if (underline){ open += `<u>`; close = `</u>` + close; }

    if (r.type === "ruby"){
      const base = escapeVttText(r.base ?? "");
      const rt = escapeVttText(r.rt ?? "");
      out += `${open}<ruby>${base}<rt>${rt}</rt></ruby>${close}`;
      continue;
    }

    const text = escapeVttText(r.text ?? "");
    out += `${open}${text}${close}`;
  }
  return out;
}

function computeContentRectInElement(videoEl){
  const ew = videoEl?.clientWidth || 0;
  const eh = videoEl?.clientHeight || 0;
  const vw = videoEl?.videoWidth || 0;
  const vh = videoEl?.videoHeight || 0;

  if (!(ew > 0 && eh > 0) || !(vw > 0 && vh > 0)){
    return { ew, eh, cw: ew, ch: eh, offX: 0, offY: 0 };
  }

  const videoAR = vw / vh;
  const elemAR = ew / eh;

  let cw = ew, ch = eh, offX = 0, offY = 0;

  if (videoAR > elemAR){
    cw = ew;
    ch = ew / videoAR;
    offX = 0;
    offY = (eh - ch) / 2;
  } else {
    ch = eh;
    cw = eh * videoAR;
    offY = 0;
    offX = (ew - cw) / 2;
  }

  return { ew, eh, cw, ch, offX, offY };
}

function detectBottomInsetPx(videoEl){
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const v = parseFloat(css.getPropertyValue("--ui-bottom-inset"));
  if (Number.isFinite(v) && v > 0) return v;

  const wrap = videoEl?.parentElement || document.body;
  const candidates = [
    "#controls", "#controlsBar", "#playerControls", "#uiControls",
    ".controls", ".controlsBar", ".playerControls", ".uiControls",
    ".bottomControls", ".controlBar", ".control-bar"
  ];

  const rectVideo = videoEl.getBoundingClientRect();
  let best = 0;

  for (const sel of candidates){
    const el = wrap.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.height <= 0) continue;

    const overlapBottom = Math.min(rectVideo.bottom, r.bottom) - Math.max(rectVideo.top, r.top);
    if (overlapBottom <= 0) continue;

    const nearBottom = Math.abs(rectVideo.bottom - r.bottom) < (rectVideo.height * 0.25);
    if (!nearBottom) continue;

    best = Math.max(best, r.height);
  }

  if (best > 0) return best;

  const base = parseFloat(css.getPropertyValue("--sub-bottom-gap"));
  if (Number.isFinite(base) && base > 0) return base;

  return 0;
}

function replaceOrAppendSetting(settingsRaw, key, valueStr){
  const raw = (settingsRaw || "").trim();
  const re = new RegExp(`(?:^|\\s)${key}:[^\\s]+`, "i");

  if (re.test(raw)){
    return raw.replace(re, (m) => {
      const lead = m.startsWith(" ") ? " " : "";
      return `${lead}${key}:${valueStr}`;
    }).trim();
  }
  return (raw ? `${raw} ${key}:${valueStr}` : `${key}:${valueStr}`).trim();
}

function correctSettingsForNative(cue, videoEl, bottomInsetPx, addAutoLine){
  const raw = (cue.settingsRaw || "").trim();
  const s = cue.settings || {};

  const { ew, eh, cw, ch, offX, offY } = computeContentRectInElement(videoEl);

  const mapX = (pct) => {
    const p = clamp(Number(pct) || 0, 0, 100);
    if (!(ew > 0 && cw > 0)) return p;
    const x = offX + (cw * p / 100);
    return clamp((x / ew) * 100, 0, 100);
  };

  const mapY = (pct) => {
    let p = clamp(Number(pct) || 0, 0, 100);
    if (!(eh > 0 && ch > 0)) return p;

    if (Number.isFinite(bottomInsetPx) && bottomInsetPx > 0){
      const shift = clamp(bottomInsetPx, 0, ch * 0.45);
      const y = (ch * p / 100) - shift;
      p = clamp((y / ch) * 100, 0, 100);
    }

    const yElem = offY + (ch * p / 100);
    return clamp((yElem / eh) * 100, 0, 100);
  };

  const mapSizeX = (pct) => {
    const p = clamp(Number(pct) || 0, 0, 100);
    if (!(ew > 0 && cw > 0)) return p;
    const w = cw * p / 100;
    return clamp((w / ew) * 100, 0, 100);
  };

  let out = raw;

  if (s?.line?.unit === "%" && Number.isFinite(s.line.value)){
    const y2 = mapY(s.line.value);
    out = replaceOrAppendSetting(out, "line", `${y2.toFixed(3)}%`);
  }

  if (s?.position?.value != null && Number.isFinite(s.position.value)){
    const x2 = mapX(s.position.value);
    const align = s.position.align ? `,${s.position.align}` : "";
    out = replaceOrAppendSetting(out, "position", `${x2.toFixed(3)}%${align}`);
  }

  if (s?.size != null && Number.isFinite(s.size)){
    const w2 = mapSizeX(s.size);
    out = replaceOrAppendSetting(out, "size", `${w2.toFixed(3)}%`);
  }

  if (addAutoLine && (!s?.line || s.line.unit === "auto") && Number.isFinite(bottomInsetPx) && bottomInsetPx > 0){
    const { ch } = computeContentRectInElement(videoEl);
    const fs = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sub-font-size")) || 20;
    const lh = fs * 1.35;
    const margin = lh * 1.6;
    const y = clamp(ch - bottomInsetPx - margin, 0, ch);
    const p = (ch > 0) ? (y / ch) * 100 : 90;
    const y2 = mapY(p);
    out = replaceOrAppendSetting(out, "line", `${y2.toFixed(3)}%`);
  }

  return out.trim();
}

function buildRegionBlocksForVtt(regions, videoEl, bottomInsetPx){
  if (!regions) return "";
  const ids = Object.keys(regions);
  if (!ids.length) return "";

  const { ew, eh, cw, ch, offX, offY } = computeContentRectInElement(videoEl);

  const mapX = (pct) => {
    const p = clamp(Number(pct) || 0, 0, 100);
    if (!(ew > 0 && cw > 0)) return p;
    const x = offX + (cw * p / 100);
    return clamp((x / ew) * 100, 0, 100);
  };
  const mapY = (pct) => {
    let p = clamp(Number(pct) || 0, 0, 100);
    if (!(eh > 0 && ch > 0)) return p;

    if (Number.isFinite(bottomInsetPx) && bottomInsetPx > 0){
      const shift = clamp(bottomInsetPx, 0, ch * 0.45);
      const y = (ch * p / 100) - shift;
      p = clamp((y / ch) * 100, 0, 100);
    }

    const yElem = offY + (ch * p / 100);
    return clamp((yElem / eh) * 100, 0, 100);
  };

  const out = [];
  for (const id of ids){
    const def = regions[id];
    if (!def) continue;

    out.push("REGION");
    out.push(`id:${def.id}`);
    if (def.width != null) out.push(`width:${def.width}%`);
    if (def.lines != null) out.push(`lines:${def.lines}`);

    if (def.regionanchor){
      out.push(`regionanchor:${def.regionanchor.x}%,${def.regionanchor.y}%`);
    }

    if (def.viewportanchor){
      const x2 = mapX(def.viewportanchor.x);
      const y2 = mapY(def.viewportanchor.y);
      out.push(`viewportanchor:${x2.toFixed(3)}%,${y2.toFixed(3)}%`);
    }

    if (def.scroll) out.push(`scroll:${def.scroll}`);
    out.push("");
  }
  return out.join("\n");
}

function collectExtraColorRulesFromCues(cues){
  const set = new Set();

  for (const cue of (cues || [])){
    const runs = cue?.runs;
    if (!Array.isArray(runs)) continue;
    for (const r of runs){
      const cls = r?.style?.classes;
      if (!Array.isArray(cls)) continue;
      for (const c of cls){
        const s = String(c || "").trim();
        if (!s) continue;

        let m = s.match(/^color([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
        if (m){
          const hex = m[1].toUpperCase();
          set.add(JSON.stringify({
            selector: `.${s}`,
            decls: { color: `#${hex}` }
          }));
          continue;
        }

        m = s.match(/^bgcolor([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
        if (m){
          const hex = m[1].toUpperCase();
          set.add(JSON.stringify({
            selector: `.${s}`,
            decls: { "background-color": `#${hex}` }
          }));
          continue;
        }
      }
    }
  }

  return [...set].map(x => {
    try{ return JSON.parse(x); }catch{ return null; }
  }).filter(Boolean);
}

/* ★修正点：
   karaoke を microcue にする時、同時刻/逆転/極短で “重なって束になる” のを潰す
*/
function expandKaraokeToMicroCues(cue){
  const segs = cue?.segments;
  if (!Array.isArray(segs) || segs.length < 2) return null;

  const MIN_DUR = 1 / 60;     // 16.6ms
  const EPS = 0.001;          // 1ms ずらし
  const out = [];

  let lastStart = -Infinity;

  for (let i = 0; i < segs.length; i++){
    let a = segs[i].at;
    let b = (i + 1 < segs.length) ? segs[i + 1].at : cue.end;

    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;

    // 同時刻/逆転のときは微小にズラす（束対策）
    if (a <= lastStart + EPS) a = lastStart + EPS;

    // cue.end を上限に
    const endCap = Number.isFinite(cue.end) ? cue.end : b;
    b = Math.min(b, endCap);

    // どうしても短い時は最小長を確保（ただしendCapを超えない）
    if (b <= a + MIN_DUR){
      b = Math.min(a + MIN_DUR, endCap);
    }

    if (!(b > a)) continue;

    out.push({
      ...cue,
      start: a,
      end: b,
      __nativePayload: runsToVttCueText(segs[i].runs || [])
    });

    lastStart = a;
  }

  return out.length ? out : null;
}

function buildEnhancedNativeVtt(track, videoEl, opts){
  const { delaySec, youtubeCorrect, expandKaraoke, addAutoLine, maxMicroCues } = opts;

  const cues0 = track?.cues || [];
  const cssCtx = track?.vttMeta?.css || null;
  const regions = track?.vttMeta?.regions || null;

  const bottomInset = youtubeCorrect ? detectBottomInsetPx(videoEl) : 0;

  const extraRules = collectExtraColorRulesFromCues(cues0);
  const styleBlock = compileVttStyleBlockFromMeta(cssCtx, extraRules);
  const regionBlock = youtubeCorrect
    ? buildRegionBlocksForVtt(regions, videoEl, bottomInset)
    : buildRegionBlocksForVtt(regions, videoEl, 0);

  const out = ["WEBVTT", ""];
  if (regionBlock) out.push(regionBlock);
  if (styleBlock) out.push(styleBlock, "");

  let microCount = 0;
  let expandK = !!expandKaraoke;

  // “隣接する完全同一cue” をスキップ（YouTubeの重複行対策）
  let lastDedupKey = "";

  for (const cue of cues0){
    if (!cue) continue;

    let chunks = null;
    if (expandK){
      chunks = expandKaraokeToMicroCues(cue);
      if (chunks){
        microCount += chunks.length;
        if (maxMicroCues != null && microCount > maxMicroCues){
          chunks = null;
          expandK = false; // ★const破壊しない
        }
      }
    }

    const list = chunks || [cue];

    const correctedSettings = youtubeCorrect
      ? correctSettingsForNative(cue, videoEl, bottomInset, !!addAutoLine)
      : (cue.settingsRaw || "").trim();

    for (const c of list){
      let a = (c.start ?? 0) + delaySec;
      let b = (c.end ?? 0) + delaySec;

      if (b <= a) b = a + 0.02; // ★束対策：0.2秒は長すぎて重なりやすい
      if (a < 0) a = 0;
      if (b < 0) continue;

      const settings = correctedSettings ? ` ${correctedSettings}` : "";
      const header = `${formatVTTTime(a)} --> ${formatVTTTime(b)}${settings}`;

      let payload = "";
      if (c.__nativePayload != null){
        payload = String(c.__nativePayload);
      } else if (c.rawText != null && String(c.rawText).trim()){
        payload = String(c.rawText);
      } else if (Array.isArray(c.runs) && c.runs.length){
        payload = runsToVttCueText(c.runs);
      } else {
        payload = String(c.text ?? c.plain ?? "");
      }

      const dedupKey = `${header}|${payload}`;
      if (dedupKey === lastDedupKey){
        continue;
      }
      lastDedupKey = dedupKey;

      out.push(header);
      out.push(payload);
      out.push("");
    }
  }

  return { vttText: out.join("\n"), cssCtx, extraRules, bottomInsetPx: bottomInset };
}

/* =========================
   public API
========================= */
export function createSubtitleEngine(videoEl, { overlayEl } = {}) {
  const worker = makeWorker();

  let mode = "native";
  let enabled = true;
  let delaySec = 0;

  let tracks = [];
  let activeTrackId = null;

  let trackEl = null;
  let blobUrl = null;

  const parent = videoEl.parentElement || document.body;
  const customOverlayEl = overlayEl || (() => {
    const d = document.createElement("div");
    d.id = "subOverlayAuto";
    parent.appendChild(d);
    return d;
  })();

  const renderer = createHtmlSubtitleRenderer(customOverlayEl, videoEl);

  const nativeStyleEl = document.createElement("style");
  nativeStyleEl.setAttribute("data-sub-native-style", "1");
  document.head.appendChild(nativeStyleEl);

  const nativeScopeAttr = "data-sub-native";
  videoEl.setAttribute(nativeScopeAttr, "1");
  const videoSelector = `video[${nativeScopeAttr}="1"]`;

  const nativeEnhance = {
    youtubeCorrect: true,
    expandKaraoke: true,
    addAutoLine: true,
    maxMicroCues: 12000,
    yOffsetFallbackPx: 0
  };

  let timer = null;

  function clearTimer(){
    if (timer){
      clearTimeout(timer);
      timer = null;
    }
  }

  function revokeBlob(){
    if (blobUrl){
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  }

  function ensureTrack(){
    if (trackEl) return trackEl;
    trackEl = document.createElement("track");
    trackEl.kind = "subtitles";
    trackEl.label = "Subtitles";
    trackEl.srclang = "ja";
    trackEl.default = true;
    videoEl.appendChild(trackEl);
    return trackEl;
  }

  function getActiveTrack(){
    if (!activeTrackId) return null;
    return tracks.find(t => t.id === activeTrackId) || null;
  }

  function disableNative(){
    if (trackEl) trackEl.mode = "disabled";
  }

  function syncRendererContext(){
    const t = getActiveTrack();
    if (!t) return;
    if (t.kind === "vtt"){
      renderer.setContext({
        vttCss: t.vttMeta?.css || null,
        vttRegions: t.vttMeta?.regions || null
      });
    } else {
      renderer.setContext({ vttCss: null, vttRegions: null });
    }
  }

  let nativeRebuildQueued = false;
  function scheduleNativeRebuild(){
    if (!(enabled && mode === "native")) return;
    if (nativeRebuildQueued) return;
    nativeRebuildQueued = true;
    requestAnimationFrame(() => {
      nativeRebuildQueued = false;
      if (enabled && mode === "native") applyNative();
    });
  }

  function applyNative(){
    const t = getActiveTrack();
    if (!t){
      if (trackEl) trackEl.mode = "disabled";
      nativeStyleEl.textContent = "";
      return;
    }

    ensureTrack();
    revokeBlob();

    let vttText = "";
    let cssCtx = null;
    let extraRules = [];
    let bottomInsetPx = 0;

    if (t.kind === "vtt"){
      const built = buildEnhancedNativeVtt(t, videoEl, {
        delaySec,
        youtubeCorrect: !!nativeEnhance.youtubeCorrect,
        expandKaraoke: !!nativeEnhance.expandKaraoke,
        addAutoLine: !!nativeEnhance.addAutoLine,
        maxMicroCues: nativeEnhance.maxMicroCues
      });
      vttText = built.vttText;
      cssCtx = built.cssCtx;
      extraRules = built.extraRules || [];
      bottomInsetPx = built.bottomInsetPx || 0;
    } else {
      const out = ["WEBVTT", ""];
      for (const c of (t.cues || [])){
        let a = (c.start ?? 0) + delaySec;
        let b = (c.end ?? 0) + delaySec;
        if (b <= a) b = a + 0.2;
        if (a < 0) a = 0;
        out.push(`${formatVTTTime(a)} --> ${formatVTTTime(b)}`);
        out.push(String(c.text ?? c.plain ?? ""));
        out.push("");
      }
      vttText = out.join("\n");
      cssCtx = null;
      extraRules = [];
      bottomInsetPx = 0;
    }

    const yOffset = (nativeEnhance.youtubeCorrect ? -bottomInsetPx : 0) + (nativeEnhance.yOffsetFallbackPx || 0);
    nativeStyleEl.textContent = compilePageCueCssFromMeta(videoSelector, cssCtx, extraRules, yOffset);

    const blob = new Blob([vttText], { type: "text/vtt" });
    blobUrl = URL.createObjectURL(blob);

    trackEl.src = blobUrl;
    trackEl.mode = (enabled && mode === "native") ? "showing" : "disabled";
  }

  function isCustomActive(){
    const t = getActiveTrack();
    return mode === "custom" && enabled && !!t?.cues?.length;
  }

  function getAdjustedTime(){
    return (videoEl.currentTime || 0) - delaySec;
  }

  function getActiveCues(track, tAdj){
    if (!track?.cues?.length) return [];
    const idx = findLastStartLE(track.startTimes, tAdj);
    if (idx < 0) return [];

    const out = [];
    let scans = 0;

    for (let j = idx; j >= 0 && scans < 180; j--, scans++){
      const c = track.cues[j];
      if (!c) break;

      if (tAdj >= c.start && tAdj < c.end){
        out.push(c);
        if (out.length >= 18) break;
      } else {
        if ((tAdj - c.start) > 240 && c.end <= tAdj) break;
      }
    }

    out.reverse();
    return out;
  }

  function renderNow(){
    if (mode !== "custom" || !enabled){
      renderer.clear();
      return;
    }

    const track = getActiveTrack();
    if (!track?.cues?.length){
      renderer.clear();
      return;
    }

    syncRendererContext();

    const tAdj = getAdjustedTime();
    const active = getActiveCues(track, tAdj);

    if (!active.length){
      renderer.clear();
      return;
    }

    const fpOrder = [];
    const fpToCue = new Map();
    for (const c of active){
      const fp = fingerprintKeyFor(c);
      if (!fpToCue.has(fp)) fpOrder.push(fp);
      fpToCue.set(fp, c);
    }
    const selected = fpOrder.map(fp => fpToCue.get(fp)).filter(Boolean);

    const rendered = selected.map(c0 => {
      const c = pickSegment(c0, tAdj);
      const region = c.settings?.region || c.region || null;
      return {
        ...c,
        region,
        key: renderSlotKeyFor(c0)
      };
    });

    renderer.setCues(rendered);
  }

  function scheduleNext(){
    clearTimer();
    if (!isCustomActive()) return;
    if (videoEl.paused || videoEl.seeking) return;

    const track = getActiveTrack();
    if (!track) return;

    const t = videoEl.currentTime || 0;
    const tAdj = t - delaySec;

    const idx = findLastStartLE(track.startTimes, tAdj);
    const active = getActiveCues(track, tAdj);

    let nextBoundaryAdj = null;

    if (active.length){
      nextBoundaryAdj = active.reduce((min, c) => Math.min(min, c.end), Infinity);
    }

    for (const c0 of active){
      const c = pickSegment(c0, tAdj);
      const nb = nextInternalSegmentBoundary(c, tAdj);
      if (Number.isFinite(nb)){
        nextBoundaryAdj = (nextBoundaryAdj == null) ? nb : Math.min(nextBoundaryAdj, nb);
      }
    }

    const nextStart = track.startTimes[idx + 1];
    if (Number.isFinite(nextStart)){
      nextBoundaryAdj = (nextBoundaryAdj == null) ? nextStart : Math.min(nextBoundaryAdj, nextStart);
    }

    if (nextBoundaryAdj == null || !Number.isFinite(nextBoundaryAdj)) return;

    const targetVideoTime = nextBoundaryAdj + delaySec;
    const rate = Math.max(0.05, Number(videoEl.playbackRate) || 1);
    let ms = ((targetVideoTime - t) / rate) * 1000;

    if (!Number.isFinite(ms)) return;
    ms = clamp(ms, 0, 60_000);

    timer = setTimeout(() => {
      renderNow();
      scheduleNext();
    }, ms + 3);
  }

  function resyncCustom(){
    clearTimer();
    renderNow();
    scheduleNext();
  }

  function setEnabled(v){
    enabled = !!v;

    if (!enabled){
      clearTimer();
      renderer.clear();
      if (trackEl) trackEl.mode = "disabled";
      nativeStyleEl.textContent = "";
      return;
    }

    if (mode === "native") applyNative();
    else { disableNative(); resyncCustom(); }
  }

  function getEnabled(){ return enabled; }

  function setDelaySec(v){
    delaySec = clamp(Number(v) || 0, -10, 10);
    if (mode === "native") applyNative();
    else resyncCustom();
  }

  function getDelaySec(){ return delaySec; }

  function setMode(next){
    const m = next === "custom" ? "custom" : "native";
    if (m === mode) return;
    mode = m;

    if (mode === "native"){
      clearTimer();
      renderer.clear();
      applyNative();
    } else {
      disableNative();
      resyncCustom();
    }
  }

  function getMode(){ return mode; }

  function listTracks(){
    return tracks.map(t => ({
      id: t.id,
      name: t.name,
      kind: t.kind,
      count: t.cues?.length || 0
    }));
  }

  function getActiveTrackId(){ return activeTrackId; }

  function setActiveTrack(idOrNull){
    const id = idOrNull || null;
    activeTrackId = id;

    if (!activeTrackId){
      clearTimer();
      renderer.clear();
      if (trackEl) trackEl.mode = "disabled";
      nativeStyleEl.textContent = "";
      return;
    }

    syncRendererContext();

    if (mode === "native") applyNative();
    else resyncCustom();
  }

  function setUserPosition(v, h){
    renderer.setUserPosition(v, h);
    if (mode === "custom") renderNow();
  }

  function setNativeEnhance(opts){
    if (!opts || typeof opts !== "object") return;
    if ("youtubeCorrect" in opts) nativeEnhance.youtubeCorrect = !!opts.youtubeCorrect;
    if ("expandKaraoke" in opts) nativeEnhance.expandKaraoke = !!opts.expandKaraoke;
    if ("addAutoLine" in opts) nativeEnhance.addAutoLine = !!opts.addAutoLine;
    if ("maxMicroCues" in opts) nativeEnhance.maxMicroCues = Math.max(2000, Number(opts.maxMicroCues) || nativeEnhance.maxMicroCues);
    if ("yOffsetFallbackPx" in opts) nativeEnhance.yOffsetFallbackPx = Number(opts.yOffsetFallbackPx) || 0;

    if (mode === "native" && enabled) applyNative();
  }

  async function addTrackFromFile(file){
    if (!file) return { ok:false, reason:"no_file" };

    const name = file.name || "subtitles";
    const lower = name.toLowerCase();

    const ext =
      lower.endsWith(".srt") ? "srt" :
      (lower.endsWith(".ass") || lower.endsWith(".ssa")) ? "ass" :
      (lower.endsWith(".webvtt")) ? "webvtt" :
      "vtt";

    const text = await file.text();

    const parsed = await new Promise((resolve) => {
      const onMsg = (e) => resolve(e.data);
      worker.addEventListener("message", onMsg, { once:true });
      worker.postMessage({ text, ext });
    });

    const cues = parsed.cues || [];
    const startTimes = parsed.startTimes || cues.map(c => c.start);
    const kind = parsed.kind || "vtt";

    if (!cues.length){
      return { ok:false, reason:"empty_or_parse_failed" };
    }

    const id = uid();
    tracks.push({
      id,
      name,
      kind: (kind === "ass") ? "ass" : (kind === "srt" ? "srt" : "vtt"),
      cues,
      startTimes,
      rawVtt: (kind === "vtt") ? text : null,
      vttMeta: (kind === "vtt") ? (parsed.vttMeta || null) : null
    });

    activeTrackId = id;

    syncRendererContext();

    if (mode === "native") applyNative();
    else resyncCustom();

    window.dispatchEvent(new CustomEvent("subtitles:tracksChanged"));
    return { ok:true, id, name, kind: tracks[tracks.length - 1].kind };
  }

  const ro = new ResizeObserver(() => scheduleNativeRebuild());
  ro.observe(videoEl);

  const mo = new MutationObserver(() => scheduleNativeRebuild());
  mo.observe(parent, { attributes: true, attributeFilter: ["class", "style"] });

  videoEl.addEventListener("loadedmetadata", scheduleNativeRebuild);
  window.addEventListener("resize", scheduleNativeRebuild);
  document.addEventListener("fullscreenchange", scheduleNativeRebuild);

  function destroy(){
    clearTimer();
    revokeBlob();

    try{ ro.disconnect(); }catch{}
    try{ mo.disconnect(); }catch{}
    videoEl.removeEventListener("loadedmetadata", scheduleNativeRebuild);
    window.removeEventListener("resize", scheduleNativeRebuild);
    document.removeEventListener("fullscreenchange", scheduleNativeRebuild);

    if (trackEl){
      try{ videoEl.removeChild(trackEl); }catch{}
      trackEl = null;
    }

    nativeStyleEl.textContent = "";
    try{ nativeStyleEl.remove(); }catch{}

    renderer.destroy();
    worker.terminate();
  }

  setEnabled(true);
  setMode("native");

  return {
    addTrackFromFile,
    listTracks,
    setActiveTrack,
    getActiveTrackId,

    setEnabled,
    getEnabled,
    setDelaySec,
    getDelaySec,
    setMode,
    getMode,

    setUserPosition,

    setNativeEnhance,

    destroy
  };
}
