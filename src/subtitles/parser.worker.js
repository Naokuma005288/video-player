// parser.worker.js (module worker)
// Parses: SRT / ASS(SSA) / WebVTT(.vtt/.webvtt)
// Returns: { kind, cues, startTimes, vttMeta? }

function normNL(s){
  return (s || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function stripBom(s){
  if (!s) return s;
  return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
}

function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }

function parseTimeSrt(t){
  // 00:00:01,234 or 00:00:01.234 or 00:01.234
  const s = (t || "").trim().replace(",", ".");
  const [main, msPart="0"] = s.split(".");
  const parts = main.split(":").map(x => Number(x));
  if (parts.some(x => !Number.isFinite(x))) return NaN;

  let hh=0, mm=0, ss=0;
  if (parts.length === 3){ [hh,mm,ss] = parts; }
  else if (parts.length === 2){ [mm,ss] = parts; }
  else { ss = parts[0]; }

  const ms = Number((msPart + "000").slice(0,3));
  const out = hh*3600 + mm*60 + ss + (ms/1000);
  return Number.isFinite(out) ? out : NaN;
}

function parseAssTime(t){
  // h:mm:ss.cs (centiseconds)
  const s = (t || "").trim();
  const parts = s.split(":");
  if (parts.length !== 3) return NaN;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  const [secStr, csStr="0"] = parts[2].split(".");
  const sec = Number(secStr);
  const cs = Number((csStr + "00").slice(0,2));
  if (![h,m,sec,cs].every(Number.isFinite)) return NaN;
  return h*3600 + m*60 + sec + (cs/100);
}

function decodeEntities(s){
  return (s || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
}

/* =========================
   WebVTT cue settings parse
========================= */
function parseVttSettings(raw){
  const out = {};
  const s = (raw || "").trim();
  if (!s) return out;

  const tokens = s.split(/\s+/g).filter(Boolean);
  for (const tok of tokens){
    const i = tok.indexOf(":");
    if (i < 0) continue;
    const k = tok.slice(0,i).trim();
    const v = tok.slice(i+1).trim();

    if (k === "region"){
      out.region = v;
      continue;
    }
    if (k === "align"){
      out.align = v;
      continue;
    }
    if (k === "vertical"){
      out.vertical = (v === "rl" || v === "lr") ? v : null;
      continue;
    }
    if (k === "size"){
      const n = Number(v.replace("%",""));
      if (Number.isFinite(n)) out.size = clamp(n, 0, 100);
      continue;
    }
    if (k === "position"){
      const [p, a] = v.split(",");
      const n = Number(String(p).replace("%",""));
      out.position = {
        value: Number.isFinite(n) ? clamp(n,0,100) : null,
        align: a ? a.trim() : null
      };
      continue;
    }
    if (k === "line"){
      const [p, a] = v.split(",");
      const pv = (p || "").trim();
      if (pv === "auto"){
        out.line = { unit:"auto", value:null, align: a ? a.trim() : null };
      } else if (pv.endsWith("%")){
        const n = Number(pv.replace("%",""));
        out.line = { unit:"%", value: Number.isFinite(n)?clamp(n,0,100):null, align: a ? a.trim() : null };
      } else {
        const n = Number(pv);
        out.line = { unit:"line", value: Number.isFinite(n)?n:null, align: a ? a.trim() : null };
      }
      continue;
    }
  }
  return out;
}

/* =========================
   WebVTT STYLE parse (subset)
========================= */
function parseCssDecls(body){
  const decls = {};
  const parts = (body || "").split(";");
  for (const part of parts){
    const p = part.trim();
    if (!p) continue;
    const i = p.indexOf(":");
    if (i < 0) continue;
    const k = p.slice(0,i).trim();
    const v = p.slice(i+1).trim();
    if (!k || !v) continue;
    decls[k] = v;
  }
  return decls;
}

function parseVttStyleBlocks(styleText){
  const css = {
    cueBaseDecls: null,
    cueRegionBaseDecls: null,
    idRules: {},
    classRules: [],
    voiceRules: {},
    langRules: {}
  };

  const text = normNL(styleText || "");
  const re = /([^{}]+)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(text))){
    const selRaw = (m[1] || "").trim();
    const body = (m[2] || "").trim();
    if (!selRaw || !body) continue;

    const decls = parseCssDecls(body);
    const selectors = selRaw.split(",").map(x => x.trim()).filter(Boolean);

    for (const sel of selectors){
      if (sel.startsWith("::cue-region")){
        css.cueRegionBaseDecls = { ...(css.cueRegionBaseDecls || {}), ...decls };
        continue;
      }
      if (!sel.startsWith("::cue")) continue;

      const paren = sel.match(/::cue\s*\((.*)\)\s*$/);
      if (!paren){
        css.cueBaseDecls = { ...(css.cueBaseDecls || {}), ...decls };
        continue;
      }

      const inside = (paren[1] || "").trim();

      const idm = inside.match(/^#([A-Za-z0-9_\-]+)$/);
      if (idm){
        const id = idm[1];
        css.idRules[id] = { ...(css.idRules[id] || {}), ...decls };
        continue;
      }

      const clm = inside.match(/^(\.[A-Za-z0-9_\-]+)+$/);
      if (clm){
        const classes = inside.split(".").filter(Boolean);
        css.classRules.push({ classes, decls });
        continue;
      }

      const vm = inside.match(/^v\s*\[\s*voice\s*=\s*("?)([^"\]]+)\1\s*\]\s*$/);
      if (vm){
        const voice = vm[2].trim();
        css.voiceRules[voice] = { ...(css.voiceRules[voice] || {}), ...decls };
        continue;
      }

      const lm = inside.match(/^:lang\(\s*([A-Za-z0-9\-]+)\s*\)\s*$/);
      if (lm){
        const lang = lm[1].trim();
        css.langRules[lang] = { ...(css.langRules[lang] || {}), ...decls };
        continue;
      }
    }
  }

  return css;
}

/* =========================
   WebVTT REGION parse
========================= */
function parsePercentPair(s){
  const t = (s || "").trim();
  const m = t.match(/^([0-9.]+)%\s*,\s*([0-9.]+)%$/);
  if (!m) return null;
  const x = Number(m[1]);
  const y = Number(m[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: clamp(x,0,100), y: clamp(y,0,100) };
}

function parseRegionBlock(lines){
  const def = {};
  for (const line of lines){
    const i = line.indexOf(":");
    if (i < 0) continue;
    const k = line.slice(0,i).trim();
    const v = line.slice(i+1).trim();

    if (k === "id") def.id = v;
    if (k === "width"){
      const n = Number(v.replace("%",""));
      if (Number.isFinite(n)) def.width = clamp(n,0,100);
    }
    if (k === "lines"){
      const n = Number(v);
      if (Number.isFinite(n)) def.lines = Math.max(1, Math.floor(n));
    }
    if (k === "regionanchor"){
      const p = parsePercentPair(v);
      if (p) def.regionanchor = p;
    }
    if (k === "viewportanchor"){
      const p = parsePercentPair(v);
      if (p) def.viewportanchor = p;
    }
    if (k === "scroll"){
      def.scroll = (v === "up") ? "up" : "none";
    }
  }
  if (!def.id) return null;
  if (def.width == null) def.width = 100;
  if (def.lines == null) def.lines = 3;
  if (!def.regionanchor) def.regionanchor = { x:0, y:100 };
  if (!def.viewportanchor) def.viewportanchor = { x:0, y:100 };
  if (!def.scroll) def.scroll = "none";
  return def;
}

/* =========================
   WebVTT inline parse -> runs (+ karaoke timestamp tags)
========================= */
function cloneStyle(st){
  return {
    classes: st.classes ? st.classes.slice() : [],
    bold: !!st.bold,
    italic: !!st.italic,
    underline: !!st.underline,
    voice: st.voice || null,
    lang: st.lang || null
  };
}

function pushTextRun(runs, text, st){
  if (!text) return;
  runs.push({ type:"text", text, style: cloneStyle(st) });
}

function parseTagOpen(tag){
  const raw = tag.replace(/^<|>$/g, "").trim();
  if (!raw) return null;
  if (raw.startsWith("/")) return null;

  const parts = raw.split(/\s+/);
  const namePart = parts[0];
  const arg = parts.slice(1).join(" ").trim();

  if (namePart.startsWith("c.")){
    const classes = namePart.split(".").slice(1).filter(Boolean);
    return { name:"c", classes, arg:null };
  }
  if (namePart === "c"){
    const classes = arg ? arg.split(".").filter(Boolean) : [];
    return { name:"c", classes, arg:null };
  }

  if (namePart === "v"){
    return { name:"v", arg: arg || null };
  }
  if (namePart === "lang"){
    return { name:"lang", arg: arg || null };
  }

  return { name: namePart.toLowerCase(), arg };
}

function isVttTimestampTag(inner){
  // <00:00:01.829> or <00:01.829>
  const s = (inner || "").trim();
  if (!s) return false;
  if (!/^\d{1,2}:\d{2}(?::\d{2})?\.\d{3}$/.test(s)) return false;
  return Number.isFinite(parseTimeSrt(s));
}

function mergeAdjacentRuns(runs){
  const out = [];
  for (const r of runs){
    if (!r || r.type !== "text"){
      out.push(r);
      continue;
    }
    const prev = out[out.length - 1];
    if (prev && prev.type === "text"){
      const a = prev.style || {};
      const b = r.style || {};
      const same =
        (a.bold === b.bold) &&
        (a.italic === b.italic) &&
        (a.underline === b.underline) &&
        (a.voice || "") === (b.voice || "") &&
        (a.lang || "") === (b.lang || "") &&
        (Array.isArray(a.classes) ? a.classes.join(",") : "") === (Array.isArray(b.classes) ? b.classes.join(",") : "");
      if (same){
        prev.text += r.text;
        continue;
      }
    }
    out.push(r);
  }
  return out;
}

function parseInlineVttWithKaraoke(text, cueStartSec, cueEndSec){
  const src = decodeEntities(text || "");
  const st = { classes:[], bold:false, italic:false, underline:false, voice:null, lang:null };
  const stack = [];

  // karaoke events: timeSec -> { runsAdd:[], plainAdd:"" }
  const events = new Map();
  function ensureEvent(t){
    const key = Number(t);
    if (!events.has(key)) events.set(key, { runsAdd:[], plainAdd:"" });
    return events.get(key);
  }

  // ALWAYS have initial event at cueStart (even if empty)
  let currentAt = Number.isFinite(cueStartSec) ? cueStartSec : 0;
  ensureEvent(currentAt);

  let rubyDepth = 0;
  let rubyBase = "";
  let rubyRt = "";
  let rubyInRt = false;
  let rubyStyleSnap = null;

  function appendText(seg){
    if (!seg) return;
    const ev = ensureEvent(currentAt);

    if (rubyDepth > 0){
      if (rubyInRt) rubyRt += seg;
      else rubyBase += seg;
      return;
    }

    pushTextRun(ev.runsAdd, seg, st);
    ev.plainAdd += seg;
  }

  function flushRubyIfClosed(){
    if (rubyDepth !== 0) return;
    if (!rubyStyleSnap) return;
    // nothing
  }

  const re = /<[^>]+>/g;
  let last = 0;
  let m;

  while ((m = re.exec(src))){
    const before = src.slice(last, m.index);
    if (before) appendText(before);

    const tag = m[0];
    const inner = tag.replace(/^<|>$/g, "").trim();

    // timestamp tag (karaoke)
    if (!inner.startsWith("/") && isVttTimestampTag(inner)){
      const tAbs = parseTimeSrt(inner);
      // clamp into cue interval (if known)
      let t = tAbs;
      if (Number.isFinite(cueStartSec)) t = Math.max(cueStartSec, t);
      if (Number.isFinite(cueEndSec)) t = Math.min(cueEndSec, t);
      currentAt = t;
      ensureEvent(currentAt);
      last = re.lastIndex;
      continue;
    }

    // closing tags
    if (inner.startsWith("/")){
      const name = inner.slice(1).trim().toLowerCase();

      if (name === "rt" && rubyDepth > 0){
        rubyInRt = false;
      } else if (name === "ruby" && rubyDepth > 0){
        rubyDepth--;
        if (rubyDepth === 0){
          // flush ruby run into current event
          const ev = ensureEvent(currentAt);
          ev.runsAdd.push({
            type:"ruby",
            base: rubyBase,
            rt: rubyRt,
            style: rubyStyleSnap ? rubyStyleSnap : cloneStyle(st)
          });
          ev.plainAdd += rubyBase; // plain uses base only
          rubyBase = "";
          rubyRt = "";
          rubyInRt = false;
          rubyStyleSnap = null;
        }
      } else {
        for (let i = stack.length - 1; i >= 0; i--){
          const it = stack[i];
          if (it && it.name === name){
            st.classes = it.prev.classes;
            st.bold = it.prev.bold;
            st.italic = it.prev.italic;
            st.underline = it.prev.underline;
            st.voice = it.prev.voice;
            st.lang = it.prev.lang;
            stack.splice(i, 1);
            break;
          }
        }
      }

      last = re.lastIndex;
      continue;
    }

    // open tags
    const info = parseTagOpen(tag);
    if (!info){
      last = re.lastIndex;
      continue;
    }

    const name = info.name;

    if (name === "ruby"){
      rubyDepth++;
      if (rubyDepth === 1){
        rubyBase = "";
        rubyRt = "";
        rubyInRt = false;
        rubyStyleSnap = cloneStyle(st);
      }
      last = re.lastIndex;
      continue;
    }

    if (name === "rt" && rubyDepth > 0){
      rubyInRt = true;
      last = re.lastIndex;
      continue;
    }

    const prev = cloneStyle(st);

    if (name === "c"){
      const classes = Array.isArray(info.classes) ? info.classes : [];
      for (const c of classes){
        if (!st.classes.includes(c)) st.classes.push(c);
      }
      stack.push({ name:"c", prev });
    } else if (name === "b"){
      st.bold = true;
      stack.push({ name:"b", prev });
    } else if (name === "i"){
      st.italic = true;
      stack.push({ name:"i", prev });
    } else if (name === "u"){
      st.underline = true;
      stack.push({ name:"u", prev });
    } else if (name === "v"){
      st.voice = info.arg || st.voice;
      stack.push({ name:"v", prev });
    } else if (name === "lang"){
      st.lang = info.arg || st.lang;
      stack.push({ name:"lang", prev });
    }

    last = re.lastIndex;
  }

  const tail = src.slice(last);
  if (tail) appendText(tail);

  // if ruby not closed -> fallback flush as plain text
  if (rubyDepth > 0){
    const merged = rubyBase;
    if (merged){
      const ev = ensureEvent(currentAt);
      pushTextRun(ev.runsAdd, merged, rubyStyleSnap || st);
      ev.plainAdd += merged;
    }
  }

  // Build cumulative segments
  const times = [...events.keys()].sort((a,b)=>a-b);
  if (!times.length){
    return { runs: [], plain: "", segments: null, hasKaraoke: false };
  }

  const segments = [];
  let cumRuns = [];
  let cumPlain = "";

  for (const t of times){
    const ev = events.get(t);
    if (ev){
      cumRuns = mergeAdjacentRuns(cumRuns.concat(ev.runsAdd));
      cumPlain += ev.plainAdd;
    }
    segments.push({ at: t, runs: cumRuns.slice(), plain: cumPlain });
  }

  const lastSeg = segments[segments.length - 1];
  const hasKaraoke = segments.length > 1;

  return {
    runs: lastSeg.runs,
    plain: lastSeg.plain,
    segments: hasKaraoke ? segments : null,
    hasKaraoke
  };
}

/* =========================
   WebVTT parse
========================= */
function parseVtt(text){
  const raw = stripBom(normNL(text || ""));
  const lines = raw.split("\n");

  let i = 0;
  if (lines[i] && lines[i].startsWith("WEBVTT")) i++;

  while (i < lines.length && lines[i].trim() !== "") i++;
  while (i < lines.length && lines[i].trim() === "") i++;

  const cues = [];
  const regions = {};
  let styleAccum = "";

  function readBlock(){
    const block = [];
    while (i < lines.length && lines[i].trim() !== ""){
      block.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].trim() === "") i++;
    return block;
  }

  const timeRe = /^(\S+)\s*-->\s*(\S+)(.*)$/;

  while (i < lines.length){
    const block = readBlock();
    if (!block.length) continue;

    const first = block[0].trim();

    if (first === "STYLE"){
      styleAccum += "\n" + block.slice(1).join("\n");
      continue;
    }

    if (first === "REGION"){
      const def = parseRegionBlock(block.slice(1));
      if (def && def.id) regions[def.id] = def;
      continue;
    }

    let idx = 0;
    let cueId = null;

    if (!timeRe.test(block[0]) && block.length >= 2 && timeRe.test(block[1])){
      cueId = block[0].trim();
      idx = 1;
    }

    const tm = block[idx].match(timeRe);
    if (!tm) continue;

    const a = parseTimeSrt(tm[1]);
    const b0 = parseTimeSrt(tm[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b0)) continue;

    const b = (b0 > a) ? b0 : (a + 0.2);

    const settingsRaw = (tm[3] || "").trim();
    const settings = parseVttSettings(settingsRaw);

    const payload = block.slice(idx+1).join("\n");
    const parsedInline = parseInlineVttWithKaraoke(payload, a, b);

    cues.push({
      cueId,
      start: a,
      end: b,
      text: parsedInline.plain,
      plain: parsedInline.plain,
      rawText: payload,
      runs: parsedInline.runs,
      segments: parsedInline.segments || null,
      settingsRaw,
      settings
    });
  }

  cues.sort((x,y) => x.start - y.start);
  const startTimes = cues.map(c => c.start);

  const css = parseVttStyleBlocks(styleAccum);

  return {
    kind: "vtt",
    cues,
    startTimes,
    vttMeta: {
      css,
      regions
    }
  };
}

/* =========================
   SRT parse
========================= */
function parseSrt(text){
  const raw = stripBom(normNL(text || ""));
  const blocks = raw.split(/\n{2,}/g).map(b => b.trim()).filter(Boolean);

  const cues = [];
  for (const b of blocks){
    const lines = b.split("\n");
    if (!lines.length) continue;

    let idx = 0;
    if (/^\d+$/.test(lines[0].trim())) idx++;

    if (idx >= lines.length) continue;
    const timeLine = lines[idx].trim();
    const m = timeLine.match(/^(.+?)\s*-->\s*(.+?)$/);
    if (!m) continue;

    const a = parseTimeSrt(m[1]);
    const c = parseTimeSrt(m[2]);
    if (!Number.isFinite(a) || !Number.isFinite(c)) continue;

    const payload = lines.slice(idx+1).join("\n").trimEnd();

    const plain = payload;
    cues.push({
      cueId: null,
      start: a,
      end: (c > a) ? c : (a + 0.2),
      text: plain,
      plain,
      rawText: payload,
      runs: [{ type:"text", text: plain, style: { classes:[], bold:false, italic:false, underline:false, voice:null, lang:null } }],
      segments: null,
      settingsRaw: "",
      settings: {}
    });
  }

  cues.sort((x,y) => x.start - y.start);
  const startTimes = cues.map(c => c.start);

  return { kind:"srt", cues, startTimes };
}

/* =========================
   ASS/SSA parse (lite)
========================= */
function bgrHexToRgbClass(hex){
  const h = (hex || "").replace(/^&?H/i, "").replace(/&$/,"").trim();
  const v = h.padStart(6,"0").slice(-6); // BBGGRR
  const bb = v.slice(0,2);
  const gg = v.slice(2,4);
  const rr = v.slice(4,6);
  return `color${rr}${gg}${bb}`.toUpperCase();
}

function parseAssTextToRuns(text){
  let src = (text || "");
  src = src.replace(/\\N/g, "\n").replace(/\\n/g, "\n").replace(/\\h/g, " ");

  const runs = [];
  const plainParts = [];

  let cur = { classes:[], bold:false, italic:false, underline:false, voice:null, lang:null };

  function push(seg){
    if (!seg) return;
    runs.push({ type:"text", text: seg, style: { ...cur, classes: cur.classes.slice() } });
    plainParts.push(seg);
  }

  const re = /\{[^}]*\}/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))){
    const before = src.slice(last, m.index);
    push(before);

    const tag = m[0].slice(1,-1);

    const cm = tag.match(/\\(?:1c|c)&H([0-9A-Fa-f]+)&/);
    if (cm){
      const cls = bgrHexToRgbClass(cm[1]);
      cur.classes = cur.classes.filter(x => !/^color[0-9A-F]{6,8}$/i.test(x));
      cur.classes.push(cls);
    }
    const bm = tag.match(/\\b([01])/);
    if (bm) cur.bold = bm[1] === "1";
    const im = tag.match(/\\i([01])/);
    if (im) cur.italic = im[1] === "1";
    const um = tag.match(/\\u([01])/);
    if (um) cur.underline = um[1] === "1";

    last = re.lastIndex;
  }
  push(src.slice(last));

  return { runs, plain: plainParts.join("") };
}

function parseAss(text){
  const raw = stripBom(normNL(text || ""));
  const lines = raw.split("\n");

  let inEvents = false;
  let format = null;
  const cues = [];

  for (let i = 0; i < lines.length; i++){
    const line = lines[i].trim();
    if (!line) continue;

    if (/^\[events\]$/i.test(line)){
      inEvents = true;
      continue;
    }
    if (/^\[.*\]$/i.test(line) && !/^\[events\]$/i.test(line)){
      inEvents = false;
      continue;
    }
    if (!inEvents) continue;

    if (/^format\s*:/i.test(line)){
      const rest = line.split(":").slice(1).join(":").trim();
      format = rest.split(",").map(x => x.trim());
      continue;
    }

    if (!/^dialogue\s*:/i.test(line)) continue;
    if (!format || format.length < 3) continue;

    const rest = line.split(":").slice(1).join(":").trim();

    const parts = [];
    let cur = "";
    let count = 0;
    for (let j = 0; j < rest.length; j++){
      const ch = rest[j];
      if (ch === "," && count < format.length - 1){
        parts.push(cur);
        cur = "";
        count++;
      } else {
        cur += ch;
      }
    }
    parts.push(cur);

    if (parts.length < format.length) continue;

    const map = {};
    for (let k = 0; k < format.length; k++){
      map[format[k].toLowerCase()] = parts[k];
    }

    const a = parseAssTime(map["start"]);
    const b = parseAssTime(map["end"]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;

    const textField = map["text"] ?? "";
    const { runs, plain } = parseAssTextToRuns(textField);

    cues.push({
      cueId: null,
      start: a,
      end: (b > a) ? b : (a + 0.2),
      text: plain,
      plain,
      rawText: plain,
      runs,
      segments: null,
      settingsRaw: "",
      settings: {}
    });
  }

  cues.sort((x,y) => x.start - y.start);
  const startTimes = cues.map(c => c.start);

  return { kind:"ass", cues, startTimes };
}

/* =========================
   worker entry
========================= */
self.onmessage = (e) => {
  const { text, ext } = e.data || {};
  const kind = (ext || "").toLowerCase();

  try{
    if (kind === "srt"){
      self.postMessage(parseSrt(text));
      return;
    }
    if (kind === "ass" || kind === "ssa"){
      self.postMessage(parseAss(text));
      return;
    }
    self.postMessage(parseVtt(text));
  }catch(err){
    self.postMessage({ kind: "vtt", cues: [], startTimes: [], error: String(err?.message || err) });
  }
};
