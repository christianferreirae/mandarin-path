'use strict';
(function () {
/* =====================================================================
   Mandarin Path – app logic
   Data lives in data/vocab.json (edit that file to add vocabulary).
   ===================================================================== */
const APP_VERSION = '1.2.0';
const HW_LIB = 'https://cdn.jsdelivr.net/npm/hanzi-writer@3/dist/hanzi-writer.min.js';
const HW_DATA = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/';
const PY_LIB = 'https://cdn.jsdelivr.net/npm/pinyin-pro@3/dist/index.js';
const K_STATE = 'mp_state_v1', K_CUSTOM = 'mp_custom_v1', K_DATA = 'mp_data_cache_v1', K_REMINDER = 'mp_push_reminder_v1';
const INTERVALS = [0, 1, 2, 4, 8, 16, 32, 64];            // days per Leitner box
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
const dayLabel = d => new Date(d * 864e5 + new Date().getTimezoneOffset() * 6e4).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/* ------------------------------ pinyin helpers ------------------------------ */
const TM = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
const MARKED = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;
const LET = 'a-zü' + 'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ';
const reNonLet = new RegExp('[^' + LET + ']', 'g');
const reSeg = new RegExp('([' + LET + ']+)([0-5]?)', 'g');
function applyTone(seg, d) {
  if (d < 1 || d > 4 || MARKED.test(seg)) return seg;
  let i = seg.indexOf('a'); if (i < 0) i = seg.indexOf('e');
  if (i < 0) { const o = seg.indexOf('ou'); if (o >= 0) i = o; }
  if (i < 0) { for (let k = seg.length - 1; k >= 0; k--) { if ('aeiouü'.indexOf(seg[k]) >= 0) { i = k; break; } } }
  if (i < 0) return seg;
  return seg.slice(0, i) + TM[seg[i]][d - 1] + seg.slice(i + 1);
}
function convUser(raw) {            // "ni3 hao3", "nǐhǎo", "nv3" -> canonical marked form without spaces
  let s = String(raw || '').normalize('NFC').toLowerCase().replace(/ɑ/g, 'a').replace(/u:/g, 'ü').replace(/v/g, 'ü');
  s = s.replace(/[’'`´\-.,!?;:，。！？、；：·…]/g, ' ');
  s = s.replace(reSeg, (m, l, d) => applyTone(l, +d || 0));
  return s.replace(reNonLet, '');
}
const normPy = p => String(p).normalize('NFC').toLowerCase().replace(/ɑ/g, 'a').replace(reNonLet, '');
const strip = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const normHan = s => String(s || '').normalize('NFC').replace(/[\s，。？！、,.?!；：…·"“”'‘’()（）\-]/g, '');
const writable = w => /^[\u4e00-\u9fff]{1,5}$/.test(w.h);

/* ------------------------------ state ------------------------------ */
const DEF = {
  v: 1, p: {}, xp: 0, streak: { n: 0, last: -1, best: 0 }, day: { d: -1, n: 0, xp: 0, goalHit: false },
  hist: {}, tot: { ok: 0, ko: 0 }, badges: {}, lastTopic: null,
  set: { goal: 20, newN: 10, auto: true, rate: 0.85, showPy: false, phrases: true, quizN: 10, noTone: false, mode: 'write', quiz: 'mixed' }
};
function loadState() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(K_STATE)); } catch (e) { s = null; }
  const d = clone(DEF);
  if (s && typeof s === 'object') {
    Object.keys(d).forEach(k => {
      if (s[k] === undefined) return;
      d[k] = (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) ? Object.assign(d[k], s[k]) : s[k];
    });
  }
  return d;
}
let S = loadState();
function save() { try { localStorage.setItem(K_STATE, JSON.stringify(S)); } catch (e) { /* storage full or blocked */ } }
function loadCustom() { try { return JSON.parse(localStorage.getItem(K_CUSTOM)) || []; } catch (e) { return []; } }
function saveCustom(a) { try { localStorage.setItem(K_CUSTOM, JSON.stringify(a)); } catch (e) { } }

/* ------------------------------ data ------------------------------ */
let DATA = null, TOPICS = [], WORDS = [], BYID = new Map(), TW = {}, CORE = [];
async function fetchData() {
  try {
    const r = await fetch('data/vocab.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    const j = JSON.parse(txt);
    try { localStorage.setItem(K_DATA, txt); } catch (e) { }
    return j;
  } catch (e) {
    const c = localStorage.getItem(K_DATA);
    if (c) return JSON.parse(c);
    throw e;
  }
}
function prepare(data) {
  DATA = data;
  TOPICS = clone(data.topics);
  const custom = loadCustom();
  if (custom.length && !TOPICS.some(t => t.id === 'custom')) TOPICS.push({ id: 'custom', name: 'My words', icon: '我', desc: 'Words you added yourself' });
  const bonus = {}; TOPICS.forEach(t => { if (t.bonus) bonus[t.id] = 1; });
  const tids = new Set(TOPICS.map(t => t.id));
  const seen = new Set();
  WORDS = [];
  data.words.concat(custom.map(c => Object.assign({ custom: 1 }, c))).forEach((w, i) => {
    const t = tids.has(w.t) ? w.t : 'custom';
    const np = normPy(w.p);
    const id = w.id || (w.h + '|' + np);
    if (seen.has(id)) return; seen.add(id);
    const o = {
      id, h: w.h, p: w.p, en: w.en, t, l: w.l || 0, k: w.k || (/[？。！，]/.test(w.h) ? 'p' : 'w'),
      alt: w.alt || [], n: w.n || '', x: !!w.x, custom: !!w.custom, i,
      topics: [t].concat((w.also || []).filter(a => tids.has(a)))
    };
    o.np = np; o.accP = [np].concat(o.alt.map(normPy)); o.sp = strip(np);
    o.core = o.topics.some(x => !bonus[x]);
    WORDS.push(o);
  });
  BYID = new Map(WORDS.map(w => [w.id, w]));
  TW = {}; TOPICS.forEach(t => TW[t.id] = []);
  WORDS.forEach(w => w.topics.forEach(t => { if (TW[t]) TW[t].push(w); }));
  CORE = WORDS.filter(w => w.core);
  // sort topics: normal first, bonus last
  TOPICS.sort((a, b) => (a.bonus ? 1 : 0) - (b.bonus ? 1 : 0));
}
const topicOf = w => TOPICS.find(t => t.id === w.t) || { name: '', icon: '' };

/* ------------------------------ SRS ------------------------------ */
const peek = id => S.p[id];
const P = id => S.p[id] || (S.p[id] = { b: 0, d: 0, ok: 0, ko: 0 });
const box = w => { const p = S.p[w.id]; return p ? p.b : 0; };
const isLearned = w => box(w) >= 1;
const isMastered = w => box(w) >= 4;
const isDue = w => { const p = S.p[w.id]; return !!p && p.b >= 1 && p.d <= today(); };
function tstats(list) {
  let learned = 0, mastered = 0, due = 0, fresh = 0;
  list.forEach(w => { const b = box(w); if (b >= 1) learned++; if (b >= 4) mastered++; if (isDue(w)) due++; if (b === 0) fresh++; });
  return { n: list.length, learned, mastered, due, fresh, learning: learned - mastered };
}
const lvlOf = xp => Math.floor(Math.sqrt(Math.max(0, xp) / 60)) + 1;
const xpFor = l => 60 * (l - 1) * (l - 1);
const LVL_NAMES = ['初学 Novice', '学徒 Apprentice', '学生 Student', '能手 Skilled', '高手 Expert', '学者 Scholar', '先生 Master', '大师 Grandmaster', '状元 Zhuangyuan'];
const lvlName = l => LVL_NAMES[Math.min(l - 1, LVL_NAMES.length - 1)];
const curStreak = () => { const d = today(); return (S.streak.last === d || S.streak.last === d - 1) ? S.streak.n : 0; };

const BADGES = [
  { id: 'first', e: '🌱', n: 'First answer', f: () => S.tot.ok + S.tot.ko >= 1 },
  { id: 'w25', e: '📘', n: '25 words learned', f: () => cnt(CORE, isLearned) >= 25 },
  { id: 'w100', e: '📗', n: '100 words learned', f: () => cnt(CORE, isLearned) >= 100 },
  { id: 'w250', e: '📙', n: '250 words learned', f: () => cnt(CORE, isLearned) >= 250 },
  { id: 'w500', e: '📕', n: '500 words learned', f: () => cnt(CORE, isLearned) >= 500 },
  { id: 'all', e: '🐉', n: 'Whole course learned', f: () => CORE.length > 0 && cnt(CORE, isLearned) >= CORE.length },
  { id: 's3', e: '🔥', n: '3-day streak', f: () => S.streak.best >= 3 },
  { id: 's7', e: '🏮', n: '7-day streak', f: () => S.streak.best >= 7 },
  { id: 's30', e: '🧧', n: '30-day streak', f: () => S.streak.best >= 30 },
  { id: 'xp500', e: '⭐', n: '500 XP', f: () => S.xp >= 500 },
  { id: 'xp2000', e: '🌟', n: '2,000 XP', f: () => S.xp >= 2000 },
  { id: 'topic', e: '🎎', n: 'Topic complete', f: () => TOPICS.some(t => !t.bonus && TW[t.id].length >= 5 && TW[t.id].every(isLearned)) },
  { id: 'm50', e: '🏆', n: '50 words mastered', f: () => cnt(CORE, isMastered) >= 50 },
  { id: 'perfect', e: '🎯', n: 'Perfect session', f: () => false }
];
const cnt = (list, fn) => { let n = 0; for (let i = 0; i < list.length; i++) if (fn(list[i])) n++; return n; };
function earn(id) {
  if (S.badges[id]) return;
  const b = BADGES.find(x => x.id === id); if (!b) return;
  S.badges[id] = today();
  toast(b.e + ' New trophy: ' + b.n);
}
function checkBadges() { BADGES.forEach(b => { if (!S.badges[b.id] && b.f()) earn(b.id); }); }

/* grade one word; returns xp gained */
function gradeWord(w, ok, retry) {
  const t = today(), p = P(w.id), lv0 = lvlOf(S.xp);
  if (ok) {
    if (retry && p.b > 0) { p.d = Math.max(p.d, t + 1); }
    else if (p.b === 0 || p.d <= t) { p.b = Math.min(7, p.b + 1); p.d = t + INTERVALS[p.b]; }
    p.ok++; S.tot.ok++;
  } else { p.ko++; S.tot.ko++; p.b = p.b > 0 ? 1 : 0; p.d = t; }
  if (S.day.d !== t) S.day = { d: t, n: 0, xp: 0, goalHit: false };
  S.day.n++; S.hist[t] = (S.hist[t] || 0) + 1;
  if (S.streak.last !== t) { S.streak.n = (S.streak.last === t - 1) ? S.streak.n + 1 : 1; S.streak.last = t; S.streak.best = Math.max(S.streak.best, S.streak.n); }
  const gain = ok ? 10 : 2; S.xp += gain; S.day.xp += gain;
  if (!S.day.goalHit && S.day.n >= S.set.goal) { S.day.goalHit = true; S.xp += 30; toast('🎯 Daily goal reached! +30 XP'); confetti(90); }
  if (lvlOf(S.xp) > lv0) toast('⬆️ Level ' + lvlOf(S.xp) + ' · ' + lvlName(lvlOf(S.xp)));
  checkBadges(); save(); paintTop();
  return gain;
}

/* ------------------------------ audio ------------------------------ */
let VOICES = [], warnedVoice = false;
function loadVoices() { try { VOICES = window.speechSynthesis ? speechSynthesis.getVoices() : []; } catch (e) { VOICES = []; } }
if ('speechSynthesis' in window) { loadVoices(); try { speechSynthesis.addEventListener('voiceschanged', loadVoices); } catch (e) { } }
const hasZh = () => VOICES.some(v => /^zh/i.test(v.lang));
const ttsOK = () => 'speechSynthesis' in window && (VOICES.length === 0 || hasZh());   // unknown yet => try anyway
function speak(text) {
  if (!('speechSynthesis' in window)) { toast('Audio is not supported in this browser'); return false; }
  if (VOICES.length && !hasZh() && !warnedVoice) { warnedVoice = true; toast('No Chinese voice found. On iPhone: Settings → Accessibility → Spoken Content → Voices → Chinese.'); }
  try {
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text).replace(/[？?！!。，,…]/g, ' '));
    const v = VOICES.find(v => /^zh[-_]CN/i.test(v.lang)) || VOICES.find(v => /^zh/i.test(v.lang));
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'zh-CN'; u.rate = S.set.rate;
    speechSynthesis.speak(u); return true;
  } catch (e) { return false; }
}

/* ------------------------------ small UI helpers ------------------------------ */
let toastT = 0;
function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 2600);
}
function loadScript(url) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = url; s.async = true; s.onload = res; s.onerror = () => rej(new Error('load ' + url)); document.head.appendChild(s); });
}
let hwPromise = null;
function loadHW() {
  if (window.HanziWriter) return Promise.resolve(window.HanziWriter);
  if (!hwPromise) hwPromise = loadScript(HW_LIB).then(() => window.HanziWriter).catch(e => { hwPromise = null; throw e; });
  return hwPromise;
}
function hwLoader(ch, onLoad, onErr) {
  fetch(HW_DATA + encodeURIComponent(ch) + '.json').then(r => { if (!r.ok) throw new Error('404'); return r.json(); }).then(onLoad).catch(e => onErr && onErr(e));
}
function bar(m, l, cls) { return '<div class="' + (cls || 'mini') + '"><i class="m" style="width:' + m + '%"></i><i class="l" style="width:' + l + '%"></i></div>'; }

/* ------------------------------ header ------------------------------ */
function paintTop() {
  const n = CORE.length, st = tstats(CORE);
  const pm = n ? 100 * st.mastered / n : 0, pl = n ? 100 * (st.learned - st.mastered) / n : 0;
  $('#pbCount').textContent = st.learned; $('#pbTotal').textContent = n;
  $('#pbPct').textContent = (n ? Math.round(100 * st.learned / n) : 0) + '%';
  $('#pbM').style.width = pm + '%'; $('#pbL').style.width = pl + '%';
  $('#chStreak').textContent = '🔥 ' + curStreak();
  $('#chLvl').textContent = 'Lv ' + lvlOf(S.xp);
}

/* ------------------------------ tabs ------------------------------ */
let TAB = 'learn';
function showTab(t) {
  TAB = t;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  ['learn', 'dict', 'add', 'me'].forEach(v => { $('#v-' + v).hidden = v !== t; });
  $('#views').scrollTop = 0;
  if (t === 'learn') renderLearn(); if (t === 'dict') renderDict(); if (t === 'add') renderAdd(); if (t === 'me') renderMe();
}

/* ------------------------------ LEARN (home) ------------------------------ */
function renderLearn() {
  const t = today(), due = cnt(CORE, isDue), done = S.day.d === t ? S.day.n : 0, goal = S.set.goal;
  const R = 32, C = 2 * Math.PI * R, frac = Math.min(1, done / goal);
  const fresh = cnt(CORE, w => box(w) === 0);
  const msg = due > 0 ? '<b>' + due + '</b> word' + (due > 1 ? 's' : '') + ' due for review.'
    : fresh > 0 ? 'Nothing due — time to learn new words!' : 'All caught up. Great work!';
  let h = '<div class="card hero"><div class="ring"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="' + R + '" fill="none" stroke="#eadfd3" stroke-width="9"/>' +
    '<circle cx="40" cy="40" r="' + R + '" fill="none" stroke="#c8312b" stroke-width="9" stroke-linecap="' + (frac > 0 ? 'round' : 'butt') + '" stroke-dasharray="' + (C * frac).toFixed(1) + ' ' + C.toFixed(1) + '"/></svg>' +
    '<div class="t"><div>' + Math.min(done, 999) + '<small>/ ' + goal + '</small></div></div></div>' +
    '<div class="tx"><b>Daily review</b><p>' + msg + '</p><button class="btn primary" data-act="daily">' + (due > 0 ? 'Start review' : 'Learn new words') + '</button></div></div>';
  h += '<button class="card" data-act="exam" style="display:flex;align-items:center;gap:12px;width:100%;margin-top:10px;text-align:left"><span class="seal" style="width:44px;height:44px;font-size:22px;flex:none">题</span><span class="grow"><b style="font-size:15px">Exam practice 题型</b><span class="note" style="display:block">Match · fill in · rearrange · write — the midterm question types</span></span><span style="color:var(--red);font-size:22px">›</span></button>';
  h += '<h2>Topics <small>' + TOPICS.filter(x => !x.bonus).length + ' topics · tap one to study it</small></h2><div class="grid">';
  TOPICS.forEach(tp => {
    const s = tstats(TW[tp.id]); if (!s.n) return;
    const pm = 100 * s.mastered / s.n, pl = 100 * s.learning / s.n, complete = s.learned === s.n;
    h += '<button class="tcard' + (tp.bonus ? ' bonus' : '') + '" data-topic="' + tp.id + '">' +
      (s.due ? '<span class="dot">' + s.due + '</span>' : complete ? '<span class="done-mark">★</span>' : '') +
      '<div class="ic">' + esc(tp.icon) + '</div><div class="nm">' + esc(tp.name) + '</div>' + bar(pm, pl) +
      '<div class="ct">' + s.learned + ' / ' + s.n + ' learned</div></button>';
  });
  h += '</div>';
  $('#v-learn').innerHTML = h;
}

/* ------------------------------ sheets ------------------------------ */
function openSheet(html) {
  const sh = $('#sheet'), sc = $('#scrim');
  sh.innerHTML = '<div class="grab"></div>' + html; sh.hidden = false; sc.hidden = false;
  requestAnimationFrame(() => { sh.classList.add('on'); sc.classList.add('on'); });
}
function closeSheet() {
  const sh = $('#sheet'), sc = $('#scrim');
  sh.classList.remove('on'); sc.classList.remove('on');
  setTimeout(() => { sh.hidden = true; sc.hidden = true; sh.innerHTML = ''; }, 230);
}
let TS = null;
function openTopic(tid) {
  const tp = TOPICS.find(t => t.id === tid); if (!tp) return;
  TS = { tid, mode: S.set.mode, quiz: S.set.quiz, newN: S.set.newN, phrases: S.set.phrases };
  renderTopicSheet();
}
function renderTopicSheet() {
  const tp = TOPICS.find(t => t.id === TS.tid), list = TW[TS.tid], s = tstats(list);
  const scope = list.filter(w => TS.phrases || w.k !== 'p');
  const quizTypes = [['mixed', 'Mixed'], ['meaning', 'Meaning'], ['hanzi', '汉字'], ['listen', '🔊 Listen'], ['pinyin', 'Pinyin']];
  const phr = cnt(list, w => w.k === 'p');
  let h = '<h3>' + esc(tp.icon) + ' · ' + esc(tp.name) + '</h3><div class="sub">' + esc(tp.desc || '') + '</div>' +
    bar(100 * s.mastered / s.n, 100 * s.learning / s.n) +
    '<div class="stats5"><div><b>' + s.fresh + '</b><span>New</span></div><div><b>' + s.learning + '</b><span>Learning</span></div><div><b>' + s.mastered + '</b><span>Mastered</span></div><div><b>' + s.due + '</b><span>Due</span></div><div><b>' + s.n + '</b><span>Total</span></div></div>' +
    '<span class="field">How do you want to study?</span><div class="seg" id="segMode">' +
    [['write', '✍️ Write'], ['recognize', '👁 Recognize'], ['quiz', '🧠 Quiz']].map(m => '<button data-m="' + m[0] + '" class="' + (TS.mode === m[0] ? 'on' : '') + '">' + m[1] + '</button>').join('') + '</div>' +
    '<div class="note" style="margin-top:6px">' + (TS.mode === 'write' ? 'See the meaning and pinyin, draw the character, then reveal it and check the stroke order.' : TS.mode === 'recognize' ? 'See the character, recall the meaning and sound, then reveal.' : 'Multiple choice, listening and typing questions with an explanation after each answer.') + '</div>';
  if (TS.mode === 'quiz') h += '<span class="field">Quiz type</span><div class="seg" id="segQuiz">' + quizTypes.map(m => '<button data-q="' + m[0] + '" class="' + (TS.quiz === m[0] ? 'on' : '') + '">' + m[1] + '</button>').join('') + '</div>';
  else h += '<span class="field">New words this session</span><div class="stepper"><button data-act="nm">−</button><b id="newN">' + TS.newN + '</b><button data-act="np">+</button></div>';
  if (phr) h += '<label class="switch"><span>Include phrases &amp; sentences <small style="color:var(--mute)">(' + phr + ')</small></span><input type="checkbox" id="tsPhr"' + (TS.phrases ? ' checked' : '') + '></label>';
  h += '<div class="row wrap" style="margin-top:12px"><button class="btn primary grow" data-act="tstart">Start</button>' +
    '<button class="btn grow" data-act="tall">Practice all</button></div>' +
    '<div class="row" style="margin-top:8px"><button class="btn ghost grow" data-act="tbrowse">Browse these ' + scope.length + ' words</button></div>';
  openSheetKeep(h);
}
function openSheetKeep(h) {   // re-render without the slide animation if already open
  const sh = $('#sheet');
  if (!sh.hidden && sh.classList.contains('on')) sh.innerHTML = '<div class="grab"></div>' + h; else openSheet(h);
}
const scopeOf = () => TW[TS.tid].filter(w => TS.phrases || w.k !== 'p');

function openWord(id) {
  const w = BYID.get(id); if (!w) return;
  const p = peek(id), tp = topicOf(w);
  let status = 'New — not studied yet';
  if (p && p.b >= 1) status = (p.b >= 4 ? 'Mastered' : 'Learning') + ' · box ' + p.b + ' · next review ' + (p.d <= today() ? 'today' : dayLabel(p.d));
  let h = '<div style="text-align:center"><div class="hz" style="font-size:' + (w.h.length <= 3 ? 72 : w.h.length <= 6 ? 48 : 30) + 'px">' + esc(w.h) + '</div>' +
    '<div class="a-py" style="font-size:22px;color:var(--red);font-weight:650;margin:4px 0">' + esc(w.p) + (w.alt.length ? ' <small style="color:var(--mute);font-weight:400">/ ' + esc(w.alt.join(', ')) + '</small>' : '') + '</div>' +
    '<div style="font-size:18px;margin-bottom:10px">' + esc(w.en) + '</div>' +
    '<div class="row" style="justify-content:center"><button class="icon-btn" data-act="wspeak" data-id="' + esc(id) + '">🔊</button></div></div>';
  if (w.n) h += '<div class="answer" style="margin-top:12px"><div class="a-note" style="margin:0">' + esc(w.n) + '</div></div>';
  if (writable(w)) h += '<div class="hwrow" id="hwrow"></div><div class="row" style="justify-content:center;gap:8px"><button class="btn sm" data-act="animate">▶ Stroke order</button><button class="btn sm" data-act="trace">✎ Trace</button></div>';
  h += '<div class="kv" style="margin-top:12px"><span>Topic</span><span>' + esc(tp.icon + ' ' + tp.name) + (w.topics.length > 1 ? ' +' + (w.topics.length - 1) : '') + '</span></div>' +
    '<div class="kv"><span>Lesson</span><span>' + (w.l ? 'L' + w.l : '—') + (w.x ? ' · extra' : '') + '</span></div>' +
    '<div class="kv"><span>Progress</span><span>' + esc(status) + '</span></div>' +
    '<div class="row wrap" style="margin-top:12px"><button class="btn sm grow" data-act="wlearn" data-id="' + esc(id) + '">Mark as learned</button><button class="btn sm grow" data-act="wreset" data-id="' + esc(id) + '">Reset</button></div>';
  openSheet(h);
  if (writable(w)) mountStrokes(w, '#hwrow', 'sheet');
}

/* ------------------------------ DICTIONARY ------------------------------ */
const DS = { q: '', topic: 'all', status: 'all', page: 1 };
function renderDict() {
  const topts = '<option value="all">All topics</option>' + TOPICS.map(t => '<option value="' + t.id + '"' + (DS.topic === t.id ? ' selected' : '') + '>' + esc(t.icon + '  ' + t.name) + '</option>').join('');
  const chips = [['all', 'All'], ['new', 'New'], ['learning', 'Learning'], ['mastered', 'Mastered'], ['due', 'Due']];
  $('#v-dict').innerHTML = '<div class="search"><input id="dq" type="search" placeholder="Search 汉字, pinyin or English…" value="' + esc(DS.q) + '" autocomplete="off" autocapitalize="off" spellcheck="false">' +
    '<div style="height:8px"></div><select id="dt" class="inp">' + topts + '</select>' +
    '<div class="filters" id="dfil">' + chips.map(c => '<button data-s="' + c[0] + '" class="' + (DS.status === c[0] ? 'on' : '') + '">' + c[1] + '</button>').join('') + '</div></div>' +
    '<div class="count" id="dcount"></div><div class="wl" id="dlist"></div><div id="dmore"></div>';
  renderDictList();
}
function dictFiltered() {
  const q = DS.q.trim(), ql = q.toLowerCase(), qs = strip(convUser(q));
  return WORDS.filter(w => {
    if (DS.topic !== 'all' && w.topics.indexOf(DS.topic) < 0) return false;
    const b = box(w);
    if (DS.status === 'new' && b !== 0) return false;
    if (DS.status === 'learning' && !(b >= 1 && b < 4)) return false;
    if (DS.status === 'mastered' && b < 4) return false;
    if (DS.status === 'due' && !isDue(w)) return false;
    if (!q) return true;
    return w.h.indexOf(q) >= 0 || w.en.toLowerCase().indexOf(ql) >= 0 || (qs.length > 0 && w.sp.indexOf(qs) >= 0);
  });
}
function renderDictList() {
  const list = dictFiltered(), max = DS.page * 80, part = list.slice(0, max);
  $('#dcount').textContent = list.length + ' word' + (list.length === 1 ? '' : 's');
  $('#dlist').innerHTML = part.length ? part.map(w => {
    const b = box(w), dot = b >= 4 ? 'm' : b >= 1 ? 'l' : '';
    return '<button class="wrow" data-word="' + esc(w.id) + '"><span class="hz" style="font-size:' + (w.h.length <= 4 ? 24 : 17) + 'px">' + esc(w.h) + '</span><span class="mid"><b>' + esc(w.p) + '</b><span>' + esc(w.en) + '</span></span><span class="sdot ' + dot + '"></span></button>';
  }).join('') : '<div class="empty">No words match your search.</div>';
  $('#dmore').innerHTML = list.length > max ? '<div class="row" style="justify-content:center;margin-top:12px"><button class="btn" data-act="dmore">Show more (' + (list.length - max) + ')</button></div>' : '';
}

/* ------------------------------ ADD ------------------------------ */
async function autoPinyin(text) {
  if (!window.pinyinPro) { try { await loadScript(PY_LIB); } catch (e) { return ''; } }
  try { return window.pinyinPro.pinyin(text, { toneType: 'symbol' }); } catch (e) { return ''; }
}
function renderAdd() {
  const custom = loadCustom();
  const topts = TOPICS.filter(t => !t.bonus).map(t => '<option value="' + t.id + '">' + esc(t.icon + '  ' + t.name) + '</option>').join('') + '<option value="custom">我  My words</option>';
  let h = '<h2 style="margin-top:4px">Add a word</h2><div class="card form">' +
    '<input class="inp" id="ah" placeholder="汉字 (e.g. 你好)" autocomplete="off" autocapitalize="off">' +
    '<div class="row"><input class="inp grow" id="ap" placeholder="pinyin (auto if empty)" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn" data-act="autopy">Auto</button></div>' +
    '<input class="inp" id="ae" placeholder="English meaning" autocomplete="off">' +
    '<select class="inp" id="at">' + topts + '</select>' +
    '<button class="btn primary" data-act="addone">Add word</button></div>' +
    '<h2>Add many at once</h2><div class="card form"><div class="note">One word per line: <code>汉字 | pinyin | English | topic-id</code>. Pinyin and topic are optional (pinyin is generated automatically when online).</div>' +
    '<textarea class="inp" id="ab" placeholder="你好 | nǐ hǎo | hello | greet&#10;火车站 | | train station | campus" spellcheck="false"></textarea>' +
    '<button class="btn primary" data-act="addbulk">Add all</button></div>';
  h += '<h2>My words <small>' + custom.length + ' saved on this device</small></h2>';
  if (custom.length) {
    h += '<div class="wl">' + custom.map((c, i) => '<div class="wrow"><span class="hz" style="font-size:22px">' + esc(c.h) + '</span><span class="mid"><b>' + esc(c.p) + '</b><span>' + esc(c.en) + '</span></span><button class="btn sm" data-act="delcustom" data-i="' + i + '">✕</button></div>').join('') + '</div>' +
      '<div class="card" style="margin-top:12px"><b>Make them permanent on GitHub</b><p class="note" style="margin:6px 0 8px">Words added here live only on this device. Copy the lines below and paste them inside <code>"words": [ … ]</code> in <code>data/vocab.json</code> (keep the commas).</p>' +
      '<pre class="out" id="exp">' + esc(custom.map(c => JSON.stringify({ h: c.h, p: c.p, en: c.en, t: c.t === 'custom' ? 'misc' : c.t, l: 0 })).join(',\n')) + '</pre>' +
      '<div class="row" style="margin-top:8px"><button class="btn sm" data-act="copyexp">Copy</button></div></div>';
  } else h += '<div class="empty">Nothing here yet. Add your first word above.</div>';
  h += '<h2>Updates &amp; offline</h2><div class="card"><div class="kv"><span>App version</span><span>' + APP_VERSION + '</span></div>' +
    '<div class="kv"><span>Vocabulary version</span><span>' + esc(DATA.version) + ' · ' + WORDS.filter(w => !w.custom).length + ' words</span></div>' +
    '<div class="row wrap" style="margin-top:10px"><button class="btn sm grow" data-act="checkdata">Check for new vocabulary</button><button class="btn sm grow" data-act="dlstrokes" id="dlbtn">Download strokes for offline</button></div>' +
    '<div class="mini" style="margin-top:10px;height:8px"><i class="l" id="dlbar" style="width:0"></i></div><p class="note" id="dltxt" style="margin:8px 0 0">Stroke-order data is fetched online the first time and cached. This button downloads all of it so it works without internet. Audio uses your phone’s built-in Chinese voice and needs no download.</p></div>';
  $('#v-add').innerHTML = h;
}
function addCustom(rows) {
  const custom = loadCustom(); let added = 0, dup = 0;
  rows.forEach(r => {
    const id = r.h + '|' + normPy(r.p);
    if (!r.h || !r.en) return;
    if (BYID.has(id) || custom.some(c => c.h + '|' + normPy(c.p) === id)) { dup++; return; }
    custom.push({ h: r.h, p: r.p, en: r.en, t: r.t || 'custom', l: 0 }); added++;
  });
  saveCustom(custom);
  return { added, dup };
}
async function addOne() {
  const h = $('#ah').value.trim(), en = $('#ae').value.trim(); let p = $('#ap').value.trim();
  if (!h || !en) { toast('Please fill in the character(s) and the English meaning'); return; }
  if (!p) { p = await autoPinyin(h); if (!p) { toast('Could not generate pinyin offline — please type it'); return; } }
  const r = addCustom([{ h, p, en, t: $('#at').value }]);
  if (r.dup) { toast('That word already exists'); return; }
  prepare(DATA); paintTop(); renderAdd(); toast('✓ Word added');
}
async function addBulk() {
  const lines = $('#ab').value.split(/\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) { toast('Paste some lines first'); return; }
  const rows = [];
  for (const ln of lines) {
    const parts = ln.split(/\s*[|\t]\s*/);
    let h = parts[0], p = parts[1] || '', en = parts[2] || '', t = (parts[3] || '').trim();
    if (parts.length === 2) { en = parts[1]; p = ''; }
    if (!p && h) p = await autoPinyin(h);
    if (t && !TOPICS.some(x => x.id === t)) t = 'custom';
    if (h && p && en) rows.push({ h, p, en, t: t || 'custom' });
  }
  const r = addCustom(rows);
  prepare(DATA); paintTop(); renderAdd();
  toast('Added ' + r.added + (r.dup ? ' · ' + r.dup + ' duplicates skipped' : '') + (rows.length < lines.length ? ' · ' + (lines.length - rows.length) + ' lines skipped' : ''), 3500);
}
async function checkData() {
  try {
    const j = await fetchData(); const before = WORDS.filter(w => !w.custom).length;
    const changed = j.version !== DATA.version || j.words.length !== before;
    prepare(j); paintTop(); renderAdd();
    const after = WORDS.filter(w => !w.custom).length;
    toast(changed ? '✓ Vocabulary updated: ' + (after - before >= 0 ? '+' : '') + (after - before) + ' words' : '✓ You already have the latest vocabulary', 3500);
  } catch (e) { toast('Could not reach the server. Check your connection.'); }
}
async function downloadStrokes() {
  const chars = Array.from(new Set(WORDS.map(w => w.h).join('').split('').filter(c => /[\u4e00-\u9fff]/.test(c))));
  const btn = $('#dlbtn'), barEl = $('#dlbar'), tx = $('#dltxt'); btn.disabled = true;
  let done = 0, fail = 0;
  const worker = async () => {
    while (chars.length) {
      const c = chars.pop();
      try { const r = await fetch(HW_DATA + encodeURIComponent(c) + '.json'); if (!r.ok) throw 0; await r.json(); } catch (e) { fail++; }
      done++; if (done % 10 === 0 || !chars.length) { const tot = done + chars.length; barEl.style.width = (100 * done / tot) + '%'; tx.textContent = 'Downloading… ' + done + ' / ' + tot; }
    }
  };
  const total = chars.length;
  await Promise.all([worker(), worker(), worker(), worker()]);
  barEl.style.width = '100%';
  tx.textContent = done >= total ? '✓ Done: ' + (total - fail) + ' characters saved' + (fail ? ' (' + fail + ' not available — e.g. radicals)' : '') + '.' : 'Stopped.';
  btn.disabled = false;
}


/* ------------------------------ PUSH REMINDERS ------------------------------ */
function loadReminderConfig() {
  const defaults = { apiUrl: '', apiToken: '', time: '09:00', enabled: false, timeZone: '' };
  try { return Object.assign(defaults, JSON.parse(localStorage.getItem(K_REMINDER) || '{}')); }
  catch (e) { return defaults; }
}
function saveReminderConfig(config) {
  try { localStorage.setItem(K_REMINDER, JSON.stringify(config)); } catch (e) { }
}
function base64UrlBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  const raw = atob(padded), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function sameBytes(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.every((v, i) => v === y[i]);
}
function reminderApiConfig() {
  const saved = loadReminderConfig();
  const urlInput = $('#reminderApiUrl'), tokenInput = $('#reminderApiToken');
  const rawUrl = urlInput && urlInput.value.trim() ? urlInput.value.trim() : saved.apiUrl;
  const rawToken = tokenInput && tokenInput.value.trim() ? tokenInput.value.trim() : saved.apiToken;
  if (!rawUrl) throw new Error('Enter your Cloudflare Worker URL first.');
  let apiUrl;
  try { apiUrl = new URL(rawUrl).origin; } catch (e) { throw new Error('The Worker URL is not valid.'); }
  if (!apiUrl.startsWith('https://') && !apiUrl.startsWith('http://localhost')) throw new Error('The Worker URL must use HTTPS.');
  if (!rawToken) throw new Error('Enter your push access token first.');
  const timeInput = $('#reminderTime'), time = timeInput ? timeInput.value : saved.time;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) throw new Error('Choose a valid reminder time.');
  return Object.assign({}, saved, { apiUrl, apiToken: rawToken, time });
}
async function reminderApi(path, config, options) {
  const res = await fetch(config.apiUrl + path, Object.assign({}, options || {}, {
    headers: Object.assign({ 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + config.apiToken }, (options || {}).headers || {})
  }));
  let data = {};
  try { data = await res.json(); } catch (e) { }
  if (!res.ok) throw new Error(data.error || ('Push service returned HTTP ' + res.status));
  return data;
}
async function enableDailyReminder() {
  try {
    const config = reminderApiConfig();
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      throw new Error('This browser does not support web push notifications.');
    }
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notification permission was not granted.');
    const keyRes = await fetch(config.apiUrl + '/api/public-key');
    if (!keyRes.ok) throw new Error('Could not connect to the push service. Check the Worker URL.');
    const keyData = await keyRes.json();
    if (!keyData.publicKey) throw new Error('The push service has no VAPID public key configured.');
    const registration = await navigator.serviceWorker.ready;
    const applicationServerKey = base64UrlBytes(keyData.publicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription && subscription.options && subscription.options.applicationServerKey &&
        !sameBytes(subscription.options.applicationServerKey, applicationServerKey)) {
      await subscription.unsubscribe(); subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    }
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    await reminderApi('/api/subscribe', config, {
      method: 'POST',
      body: JSON.stringify({ subscription: subscription.toJSON(), enabled: true, time: config.time, timeZone, days: [0,1,2,3,4,5,6] })
    });
    config.enabled = true; config.timeZone = timeZone;
    saveReminderConfig(config); renderMe();
    toast('✓ Daily reminder enabled for ' + config.time);
  } catch (e) { toast(e.message || 'Could not enable the daily reminder', 4000); }
}
async function disableDailyReminder() {
  try {
    const config = loadReminderConfig();
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription && config.apiUrl && config.apiToken) {
      await reminderApi('/api/subscribe', config, { method: 'DELETE', body: JSON.stringify({ endpoint: subscription.endpoint }) });
      await subscription.unsubscribe();
    } else if (subscription) { await subscription.unsubscribe(); }
    config.enabled = false; saveReminderConfig(config); renderMe();
    toast('Daily reminder disabled');
  } catch (e) { toast(e.message || 'Could not disable the reminder', 4000); }
}
async function testDailyReminder() {
  try {
    const config = loadReminderConfig();
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) throw new Error('No push subscription found. Enable the reminder first.');
    await reminderApi('/api/test', config, { method: 'POST', body: JSON.stringify({ subscription: subscription.toJSON() }) });
    toast('Test notification sent');
  } catch (e) { toast(e.message || 'Could not send a test notification', 4000); }
}

/* ------------------------------ ME (profile) ------------------------------ */
function renderMe() {
  const rem = loadReminderConfig();
  const lv = lvlOf(S.xp), a = xpFor(lv), b = xpFor(lv + 1), pct = Math.round(100 * (S.xp - a) / (b - a));
  const st = tstats(CORE), acc = S.tot.ok + S.tot.ko ? Math.round(100 * S.tot.ok / (S.tot.ok + S.tot.ko)) : 0;
  const t = today(), days = [];
  for (let i = 6; i >= 0; i--) { const d = t - i; days.push({ d, n: S.hist[d] || 0 }); }
  const mx = Math.max(10, S.set.goal, ...days.map(x => x.n));
  const wk = days.map(x => '<div><i style="height:' + Math.max(3, 100 * x.n / mx * 0.62) + 'px;opacity:' + (x.n ? 1 : .25) + '"></i>' + ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(x.d * 864e5 + new Date().getTimezoneOffset() * 6e4).getDay()] + '</div>').join('');
  const sel = (key, vals) => '<select class="inp" data-set="' + key + '" style="width:auto;padding:8px 10px">' + vals.map(v => '<option value="' + v + '"' + (+S.set[key] === v ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>';
  const sw = (key, label) => '<label class="switch"><span>' + label + '</span><input type="checkbox" data-set="' + key + '"' + (S.set[key] ? ' checked' : '') + '></label>';
  let h = '<div class="card"><div class="lvl"><div class="badge">' + esc(lvlName(lv).split(' ')[0]) + '</div><div class="grow"><b>Level ' + lv + ' · ' + esc(lvlName(lv).split(' ').slice(1).join(' ')) + '</b>' +
    '<div class="note">' + S.xp + ' XP · ' + (b - S.xp) + ' to next level</div><div class="xpbar"><i style="width:' + pct + '%"></i></div></div></div></div>' +
    '<h2>Progress</h2><div class="card"><div class="kv"><span>Words learned</span><span>' + st.learned + ' / ' + CORE.length + '</span></div>' +
    '<div class="kv"><span>Words mastered</span><span>' + st.mastered + '</span></div><div class="kv"><span>Due now</span><span>' + st.due + '</span></div>' +
    '<div class="kv"><span>Answers (accuracy)</span><span>' + (S.tot.ok + S.tot.ko) + ' (' + acc + '%)</span></div>' +
    '<div class="kv"><span>Current / best streak</span><span>🔥 ' + curStreak() + ' / ' + S.streak.best + ' days</span></div>' +
    '<div class="week">' + wk + '</div></div>' +
    '<h2>Trophies <small>' + Object.keys(S.badges).length + ' / ' + BADGES.length + '</small></h2><div class="trophies">' +
    BADGES.map(b => '<div class="tro' + (S.badges[b.id] ? ' on' : '') + '"><span class="e">' + b.e + '</span>' + esc(b.n) + '</div>').join('') + '</div>' +
    '<h2>Settings</h2><div class="card">' +
    '<div class="switch"><span>Daily goal (answers)</span>' + sel('goal', [10, 20, 30, 50, 100]) + '</div>' +
    '<div class="switch"><span>New words per session</span>' + sel('newN', [5, 10, 15, 20, 30]) + '</div>' +
    '<div class="switch"><span>Quiz length</span>' + sel('quizN', [5, 10, 15, 20, 30]) + '</div>' +
    '<div class="switch"><span>Voice speed</span>' + sel('rate', [0.6, 0.75, 0.85, 1]) + '</div>' +
    sw('auto', 'Play audio when I reveal a card') + sw('showPy', 'Show pinyin on “Recognize” cards') + sw('phrases', 'Include phrases by default') + sw('noTone', 'Accept typed pinyin without tones') +
    '<div class="row" style="margin-top:8px"><button class="btn sm" data-act="testvoice">🔊 Test Chinese voice</button></div></div>' +
    '<h2>Daily study reminder</h2><div class="card">' +
    '<div class="kv"><span>Status</span><span>' + (rem.enabled ? 'Enabled · ' + esc(rem.time) : 'Off') + '</span></div>' +
    '<label class="field" for="reminderTime">Reminder time (your local time)</label><input class="inp" id="reminderTime" type="time" value="' + esc(rem.time || '09:00') + '">' +
    '<label class="field" for="reminderApiUrl">Cloudflare Worker URL</label><input class="inp" id="reminderApiUrl" type="url" inputmode="url" placeholder="https://mandarin-path-push.YOUR-SUBDOMAIN.workers.dev" value="' + esc(rem.apiUrl || '') + '">' +
    '<label class="field" for="reminderApiToken">Push access token</label><input class="inp" id="reminderApiToken" type="password" autocomplete="off" placeholder="' + (rem.apiToken ? 'Saved on this device — leave blank to keep it' : 'Paste the token you created for the Worker') + '">' +
    '<p class="note" style="margin:8px 0">Sends a notification every day, even when the app is closed. Time zone: ' + esc(rem.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'local') + '. On iPhone, install Mandarin Path to the Home Screen first (iOS 16.4+).</p>' +
    '<div class="row wrap" style="margin-top:10px"><button class="btn primary grow" data-act="enableReminder">' + (rem.enabled ? 'Save reminder settings' : 'Enable daily reminder') + '</button>' +
    (rem.enabled ? '<button class="btn sm" data-act="testReminder">Test</button><button class="btn sm bad" data-act="disableReminder">Turn off</button>' : '') + '</div>' +
    '<p class="note" style="margin:10px 0 0">One-time setup is required for the free Cloudflare push service. Follow the Daily push reminders section in the GitHub README.</p></div>' +
    '<h2>Backup</h2><div class="card"><p class="note" style="margin:0 0 10px">Your progress is stored on this device. Make a backup before changing phones or clearing browser data.</p>' +
    '<div class="row wrap"><button class="btn sm grow" data-act="bkdl">Download backup</button><button class="btn sm grow" data-act="bkcopy">Copy as text</button></div>' +
    '<textarea class="inp" id="bktxt" placeholder="Paste a backup here to restore it…" style="margin-top:10px;min-height:70px" spellcheck="false"></textarea>' +
    '<div class="row wrap" style="margin-top:8px"><button class="btn sm grow" data-act="bkrestore">Restore from text</button><label class="btn sm grow" style="cursor:pointer">Restore from file<input type="file" id="bkfile" accept=".json,application/json" hidden></label></div></div>' +
    '<h2>Danger zone</h2><div class="card"><button class="btn bad sm" data-act="resetall">Reset all progress</button></div>' +
    '<p class="note" style="text-align:center;margin:18px 0 0">Mandarin Path v' + APP_VERSION + ' · vocabulary ' + esc(DATA.version) + '<br>Stroke data: Hanzi Writer · Audio: your device’s voice</p>';
  $('#v-me').innerHTML = h;
}
function backupObj() { return { app: 'mandarin-path', v: 1, saved: new Date().toISOString(), state: S, custom: loadCustom() }; }
function restoreObj(o) {
  if (!o || o.app !== 'mandarin-path' || !o.state) throw new Error('bad');
  S = Object.assign(clone(DEF), o.state); S.set = Object.assign(clone(DEF.set), o.state.set || {});
  save(); saveCustom(o.custom || []); prepare(DATA); paintTop(); renderMe();
}

/* =====================================================================
   SESSIONS
   ===================================================================== */
let SES = null, HWS = [], TS_LAST = null;
const hzSize = (h, max) => { const n = [...h].length; return Math.min(max || 72, n <= 2 ? 72 : n <= 4 ? 56 : n <= 6 ? 42 : n <= 10 ? 32 : 24); };

function openSession(title) {
  const el = $('#session'); el.hidden = false;
  el.innerHTML = '<div class="s-top"><button class="x" data-act="sx" aria-label="Close">✕</button><div class="ttl">' + esc(title) + '</div><div class="cnt" id="scnt"></div></div>' +
    '<div class="s-bar"><i id="sbar"></i></div><div class="s-body" id="sbody"></div><div class="s-foot" id="sfoot"></div>';
  document.body.style.overflow = 'hidden';
}
function closeSession() {
  const el = $('#session'); el.hidden = true; el.innerHTML = ''; SES = null; HWS = [];
  document.body.style.overflow = '';
  try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { }
  paintTop(); showTab(TAB);
}
const setProg = (d, t) => { const b = $('#sbar'); if (b) b.style.width = (t ? 100 * d / t : 0) + '%'; const c = $('#scnt'); if (c) c.textContent = d + ' / ' + t; };
const foot = h => { $('#sfoot').innerHTML = h; };
const body = h => { const b = $('#sbody'); b.innerHTML = h; b.scrollTop = 0; return b; };

/* ---------- queues ---------- */
function buildQueue(scope, o) {
  if (o.ignore) return shuffle(scope.slice()).slice(0, o.limit || 40);
  const due = scope.filter(isDue).sort((a, b) => peek(a.id).d - peek(b.id).d).slice(0, o.limit || 40);
  const fresh = scope.filter(w => box(w) === 0).slice(0, o.newN);
  return shuffle(due.concat(fresh));
}
function pickQuizWords(scope, n, ignore) {
  const t = today();
  const sc = w => { const p = peek(w.id); const base = !p || p.b === 0 ? 1.2 : (p.d <= t ? 2 : 0.6); return base + Math.random() * (ignore ? 3 : 1.2); };
  return scope.map(w => [sc(w), w]).sort((a, b) => b[0] - a[0]).slice(0, n).map(x => x[1]);
}

function startDaily() {
  const due = CORE.filter(isDue).sort((a, b) => peek(a.id).d - peek(b.id).d).slice(0, 40);
  const okp = w => S.set.phrases || w.k !== 'p';
  let fresh = (S.lastTopic && TW[S.lastTopic] ? TW[S.lastTopic] : []).filter(w => box(w) === 0 && okp(w) && w.core);
  if (!fresh.length) { for (const tp of TOPICS) { if (tp.bonus) continue; fresh = TW[tp.id].filter(w => box(w) === 0 && okp(w)); if (fresh.length) break; } }
  const mode = S.set.mode === 'quiz' ? 'quiz' : S.set.mode;
  if (mode === 'quiz') {
    const words = due.concat(fresh.slice(0, S.set.newN)); if (!words.length) { toast('Nothing to review right now 🎉'); return; }
    startQuiz(shuffle(words).slice(0, Math.max(S.set.quizN, 10)), 'Daily review', S.set.quiz, CORE); return;
  }
  const q = shuffle(due.concat(fresh.slice(0, S.set.newN)));
  if (!q.length) { toast('Nothing to review right now 🎉'); return; }
  startFlash(q, mode, 'Daily review');
}
function startFromTopic(ignore) {
  const scope = scopeOf(), tp = TOPICS.find(t => t.id === TS.tid);
  S.set.mode = TS.mode; S.set.quiz = TS.quiz; S.set.newN = TS.newN; S.set.phrases = TS.phrases; S.lastTopic = TS.tid; save();
  closeSheet();
  if (TS.mode === 'quiz') {
    const words = pickQuizWords(scope, S.set.quizN, ignore);
    if (!words.length) { toast('No words in this selection'); return; }
    setTimeout(() => startQuiz(words, tp.name, TS.quiz, scope), 180); return;
  }
  const q = buildQueue(scope, { newN: TS.newN, ignore });
  if (!q.length) { toast('Nothing due in this topic. Try “Practice all”.'); return; }
  setTimeout(() => startFlash(q, TS.mode, tp.name), 180);
}

/* ---------- answer / explanation panel ---------- */
function answerHTML(w, o) {
  o = o || {};
  let h = '<div class="answer">';
  if (o.verdict) h += '<div class="verdict ' + (o.verdict.ok ? 'ok' : 'ko') + '">' + (o.verdict.ok ? '✓ Correct' : '✗ Not quite') + (o.verdict.sub ? '<small>' + esc(o.verdict.sub) + '</small>' : '') + '</div>';
  h += '<div class="a-hz hz" style="font-size:' + hzSize(w.h, 56) + 'px">' + esc(w.h) + '</div>' +
    '<div class="a-py">' + esc(w.p) + (w.alt.length ? ' <small style="color:var(--mute);font-weight:400;font-size:14px">/ ' + esc(w.alt.join(', ')) + '</small>' : '') + '</div>' +
    '<div class="a-en">' + esc(w.en) + '</div>' +
    '<div class="row" style="justify-content:center;margin-top:12px"><button class="btn sm" data-act="speak">🔊 Listen</button></div>';
  if (w.n) h += '<div class="a-note">' + esc(w.n) + '</div>';
  if (o.strokes && writable(w)) h += '<div class="hwrow" id="hwrow"></div><div class="row" style="justify-content:center;gap:8px"><button class="btn sm" data-act="animate">▶ Stroke order</button><button class="btn sm" data-act="trace">✎ Trace</button></div>';
  return h + '</div>';
}

/* ---------- stroke order (Hanzi Writer) ---------- */
function mountStrokes(w, sel) {
  const box = $(sel); if (!box) return; HWS = [];
  box.innerHTML = '<span class="note">Loading stroke order…</span>';
  loadHW().then(HW => {
    const b = $(sel); if (!b) return; b.innerHTML = '';
    const chars = Array.from(w.h), avail = Math.min(b.clientWidth || 320, 520), size = Math.max(64, Math.min(110, Math.floor(avail / chars.length) - 8));
    chars.forEach(ch => {
      const d = document.createElement('div'); d.className = 'hwbox'; b.appendChild(d);
      try {
        HWS.push(HW.create(d, ch, {
          width: size, height: size, padding: 6, strokeColor: '#2a1f1d', radicalColor: '#c8312b', outlineColor: '#eadfd3', showOutline: true,
          strokeAnimationSpeed: 1.2, delayBetweenStrokes: 220, charDataLoader: hwLoader,
          onLoadCharDataError: () => { d.innerHTML = '<div class="hz" style="width:' + size + 'px;height:' + size + 'px;line-height:' + size + 'px;text-align:center;font-size:' + Math.round(size * .7) + 'px">' + esc(ch) + '</div>'; }
        }));
      } catch (e) { d.textContent = ch; }
    });
  }).catch(() => { const b = $(sel); if (b) b.innerHTML = '<span class="note">Stroke order needs an internet connection the first time (it is saved afterwards).</span>'; });
}
function hwAnimate() {
  if (!HWS.length) { toast('Stroke order is not loaded yet'); return; }
  let i = 0;
  HWS.forEach(x => { try { x.hideCharacter(); } catch (e) { } });
  const next = () => { if (i >= HWS.length) return; const wr = HWS[i++]; try { wr.animateCharacter({ onComplete: () => setTimeout(next, 250) }); } catch (e) { next(); } };
  next();
}
function hwTrace() {
  if (!HWS.length) { toast('Stroke order is not loaded yet'); return; }
  let i = 0;
  const next = () => { if (i >= HWS.length) { toast('Nice tracing! ✍️'); return; } const wr = HWS[i++]; try { wr.quiz({ onComplete: () => setTimeout(next, 300) }); } catch (e) { next(); } };
  next();
}

/* ---------- handwriting pads ---------- */
function makePads(w) {
  const box = $('#pads'); if (!box) return;
  const chars = Array.from(w.h), n = chars.length;
  const avail = Math.min(box.clientWidth || 320, 560);
  const size = Math.max(72, Math.min(176, Math.floor((avail - (n - 1) * 8) / n)));
  SES.pads = []; SES.order = [];
  chars.forEach((c, idx) => {
    const d = document.createElement('div'); d.className = 'pad'; d.style.width = d.style.height = size + 'px';
    const cv = document.createElement('canvas'); d.appendChild(cv); box.appendChild(d);
    SES.pads.push(initPad(cv, size - 4, idx));
  });
}
function initPad(cv, size, idx) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  cv.width = cv.height = Math.round(size * dpr);
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
  const pad = { strokes: [] }; let cur = null;
  const lw = Math.max(5, size / 16);
  function drawStroke(s) {
    if (!s.length) return;
    ctx.beginPath(); ctx.moveTo(s[0][0], s[0][1]);
    if (s.length === 1) { ctx.lineTo(s[0][0] + .1, s[0][1] + .1); }
    for (let i = 1; i < s.length - 1; i++) { const mx = (s[i][0] + s[i + 1][0]) / 2, my = (s[i][1] + s[i + 1][1]) / 2; ctx.quadraticCurveTo(s[i][0], s[i][1], mx, my); }
    if (s.length > 1) ctx.lineTo(s[s.length - 1][0], s[s.length - 1][1]);
    ctx.stroke();
  }
  pad.redraw = () => {
    ctx.clearRect(0, 0, size, size); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#2a1f1d'; ctx.lineWidth = lw;
    pad.strokes.forEach(drawStroke); if (cur) drawStroke(cur);
  };
  const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * size / r.width, (e.clientY - r.top) * size / r.height]; };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (x) { } cur = [pt(e)]; pad.redraw(); });
  cv.addEventListener('pointermove', e => { if (!cur) return; e.preventDefault(); cur.push(pt(e)); pad.redraw(); });
  const end = e => { if (!cur) return; pad.strokes.push(cur); SES.order.push(idx); cur = null; pad.redraw(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  pad.clear = () => { pad.strokes = []; cur = null; pad.redraw(); };
  return pad;
}
function padUndo() {
  if (!SES || !SES.pads) return;
  const i = SES.order.pop(); if (i === undefined) return;
  SES.pads[i].strokes.pop(); SES.pads[i].redraw();
}
function padClear() { if (!SES || !SES.pads) return; SES.pads.forEach(p => p.clear()); SES.order = []; }

/* ---------- flashcards ---------- */
function startFlash(queue, mode, title) {
  SES = { kind: 'flash', mode, queue: queue.slice(), total: queue.length, done: 0, ok: 0, ko: 0, xp: 0, failed: new Set(), misses: new Map(), cur: null, curWord: null, rev: false,
    restart: () => { closeSession(); startFlash(queue, mode, title); } };
  SES.title = title;
  openSession(title); setProg(0, SES.total); flashCard();
}
function flashCard() {
  const w = SES.queue[0]; if (!w) return flashEnd();
  const mode = (SES.mode === 'write' && writable(w)) ? 'write' : 'recognize';
  SES.cur = { w, mode }; SES.curWord = w; SES.rev = false; SES.pads = null; HWS = [];
  const tp = topicOf(w);
  let h = '<div class="fc"><div class="meta">' + esc(tp.icon + ' ' + tp.name) + (w.l ? ' · L' + w.l : '') + (SES.failed.has(w.id) ? ' · retry' : box(w) === 0 ? ' · new' : '') + '</div>';
  if (mode === 'write') {
    h += '<div class="en">' + esc(w.en) + '</div><div class="py">' + esc(w.p) + ' <button class="icon-btn" data-act="speak" aria-label="Listen">🔊</button></div>' +
      '<div class="q-lab">Write it by hand</div><div class="pads" id="pads"></div>' +
      '<div class="tools"><button class="btn sm" data-act="undo">↶ Undo</button><button class="btn sm" data-act="clear">⌫ Clear</button></div>';
  } else {
    h += '<div class="q-lab">What does it mean? How is it said?</div><div class="q-prompt"><div class="hz" style="font-size:' + hzSize(w.h) + 'px">' + esc(w.h) + '</div>' +
      (S.set.showPy ? '<div class="py">' + esc(w.p) + '</div>' : '') + '</div><div class="row" style="justify-content:center"><button class="icon-btn" data-act="speak" aria-label="Listen">🔊</button></div>';
  }
  h += '<div id="ans"></div></div>';
  body(h); foot('<button class="btn primary" data-act="reveal">Reveal</button>');
  if (mode === 'write') makePads(w);
}
function flashReveal() {
  if (!SES || SES.rev) return;
  const w = SES.cur.w; SES.rev = true;
  $('#ans').innerHTML = answerHTML(w, { strokes: true });
  foot('<button class="btn bad" data-act="bad">✗ Again</button><button class="btn good" data-act="good">✓ Got it</button>');
  if (S.set.auto) speak(w.h);
  if (writable(w)) mountStrokes(w, '#hwrow');
  const a = $('#ans'); setTimeout(() => { try { a.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { } }, 60);
}
function flashGrade(ok) {
  if (!SES || !SES.rev) return;
  const w = SES.cur.w, retry = SES.failed.has(w.id);
  SES.xp += gradeWord(w, ok, retry); SES.queue.shift();
  if (ok) { SES.ok++; SES.done++; }
  else { SES.ko++; SES.failed.add(w.id); SES.misses.set(w.id, w); SES.queue.splice(Math.min(SES.queue.length, 3), 0, w); }
  setProg(SES.done, SES.total); flashCard();
}
function flashEnd() {
  if (SES.total >= 8 && SES.ko === 0) earn('perfect');
  S.xp += 20; SES.xp += 20; save(); paintTop();
  endScreen({ ok: SES.ok, ko: SES.ko, koLabel: 'Retries', xp: SES.xp, misses: Array.from(SES.misses.values()), total: SES.total, title: 'Session complete' });
}

/* ---------- quiz ---------- */
const STOP = new Set('to a an the of be in on at as for and or with by from is are'.split(' '));
const toks = en => new Set(en.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(x => x && !STOP.has(x)));
function similar(a, b) {
  if (a.id === b.id || a.h === b.h || a.np === b.np || a.en === b.en) return true;
  const ta = toks(a.en), tb = toks(b.en); for (const x of ta) if (tb.has(x)) return true; return false;
}
const lab = (w, kind) => kind === 'h' ? w.h : w.en;
function distract(w, kind, n, pool) {
  const have = new Set(), cand = [];
  const add = list => list.forEach(x => { if (!have.has(x.id) && !similar(w, x)) { have.add(x.id); cand.push(x); } });
  add(pool); if (cand.length < n * 3) add(TW[w.t] || []); if (cand.length < n * 3) add(WORDS);
  const sc = x => (x.t === w.t ? 2 : 0) + (Math.abs(x.h.length - w.h.length) <= 1 ? 1 : 0) + (x.k === w.k ? 1 : 0) + Math.random() * 1.6;
  cand.sort((a, b) => sc(b) - sc(a));   // (re-scored per comparison; randomness is fine here)
  const out = [], seen = new Set([lab(w, kind)]);
  for (const x of cand) { const d = lab(x, kind); if (seen.has(d)) continue; seen.add(d); out.push(x); if (out.length === n) break; }
  return out;
}
function startQuiz(words, title, kind, pool) {
  const canL = ttsOK();
  const pt = w => {
    if (kind === 'mixed') { const t = ['meaning', 'hanzi', 'pinyin']; if (canL) t.push('listen', 'listen'); return t[Math.floor(Math.random() * t.length)]; }
    if (kind === 'listen' && !canL) return 'meaning';
    return kind;
  };
  SES = { kind: 'quiz', qs: words.map(w => ({ w, type: pt(w) })), i: 0, ok: 0, ko: 0, xp: 0, combo: 0, misses: [], ans: false, pool: pool || WORDS, title,
    restart: () => { closeSession(); startQuiz(words, title, kind, pool); } };
  openSession(title + ' · Quiz'); quizQ();
}
function quizQ() {
  const q = SES.qs[SES.i]; if (!q) return quizEnd();
  SES.ans = false; SES.curWord = q.w; SES.opts = null; setProg(SES.i, SES.qs.length);
  const w = q.w, t = q.type; let lb = '', prompt = '', opts = null, kind = 'm', typed = false;
  if (t === 'meaning') { lb = 'What does it mean?'; prompt = '<div class="hz" style="font-size:' + hzSize(w.h) + 'px">' + esc(w.h) + '</div>' + (S.set.showPy ? '<div class="py">' + esc(w.p) + '</div>' : ''); }
  else if (t === 'hanzi') { lb = 'Which one is it?'; prompt = '<div class="txt">' + esc(w.en) + '</div>'; kind = 'h'; }
  else if (t === 'listen') { lb = 'Listen and choose the meaning'; prompt = '<button class="icon-btn" data-act="speak" style="width:84px;height:84px;font-size:38px" aria-label="Play">🔊</button>'; }
  else { lb = 'Type the pinyin'; prompt = '<div class="hz" style="font-size:' + hzSize(w.h) + 'px">' + esc(w.h) + '</div>'; typed = true; }
  let h = '<div class="q-lab">Question ' + (SES.i + 1) + ' of ' + SES.qs.length + (SES.combo >= 2 ? ' · 🔥 ' + SES.combo + ' in a row' : '') + '</div><div class="q-prompt">' + prompt + '</div><div id="qa">';
  if (typed) {
    h += '<div class="typebox"><input id="qin" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="nǐ hǎo  or  ni3 hao3"><button class="btn primary" data-act="qcheck">Check</button></div>' +
      '<div class="hintline">Tone marks, tone numbers (ni3) and v for ü all work.</div>';
  } else {
    opts = shuffle([w].concat(distract(w, kind, 3, SES.pool))); SES.opts = opts; SES.okind = kind;
    const long = opts.some(o => [...lab(o, kind)].length > 16 || (kind === 'h' && o.h.length > 5));
    h += '<div class="opts' + (long ? ' one' : '') + '">' + opts.map((o, i) => '<button class="opt' + (kind === 'h' ? ' hzopt' : '') + '" data-i="' + i + '">' + esc(lab(o, kind)) + (kind === 'h' && S.set.showPy ? '<small>' + esc(o.p) + '</small>' : '') + '</button>').join('') + '</div>';
  }
  h += '</div><div id="qx"></div>';
  body(h); foot('');
  if (typed) { const i = $('#qin'); if (i) i.focus(); }
  if (t === 'listen') setTimeout(() => { if (SES && SES.curWord === w && !SES.ans) speak(w.h); }, 200);
}
function quizPick(i) {
  if (!SES || SES.ans || !SES.opts) return;
  const w = SES.qs[SES.i].w, ok = SES.opts[i].id === w.id;
  $$('#qa .opt').forEach((b, k) => { if (SES.opts[k].id === w.id) b.classList.add('good'); else if (k === i) b.classList.add('bad'); b.disabled = true; });
  quizResolve(ok, ok ? '' : 'You chose: ' + lab(SES.opts[i], SES.okind));
}
function quizCheck() {
  if (!SES || SES.ans) return;
  const w = SES.qs[SES.i].w, raw = $('#qin').value, u = convUser(raw); if (!u) return;
  const acc = w.accP;
  let ok = acc.indexOf(u) >= 0, sub = ok ? '' : 'You typed: ' + raw;
  if (!ok && acc.some(a => strip(a) === strip(u))) { if (S.set.noTone) ok = true; else sub = 'Close — the syllables are right but the tones are not. You typed: ' + raw; }
  $('#qin').disabled = true;
  quizResolve(ok, ok ? '' : sub);
}
function quizResolve(ok, sub) {
  SES.ans = true; const w = SES.qs[SES.i].w;
  let gain = gradeWord(w, ok, false);
  if (ok) { SES.ok++; SES.combo++; const bonus = Math.min(5, SES.combo - 1); if (bonus > 0) { S.xp += bonus; gain += bonus; save(); paintTop(); } }
  else { SES.ko++; SES.combo = 0; SES.misses.push(w); }
  SES.xp += gain;
  $('#qx').innerHTML = answerHTML(w, { verdict: { ok, sub } });
  foot('<button class="btn primary" data-act="cont" id="contBtn">' + (SES.i + 1 >= SES.qs.length ? 'Finish' : 'Continue') + '</button>');
  setTimeout(() => { const b = $('#contBtn'); if (b) b.focus({ preventScroll: true }); try { $('#qx').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { } }, 60);
  if (S.set.auto) speak(w.h);
  SES.t0 = Date.now();
}
function quizNext() {
  if (!SES || !SES.ans || Date.now() - (SES.t0 || 0) < 250) return;
  SES.i++; if (SES.i >= SES.qs.length) quizEnd(); else quizQ();
}
function quizEnd() {
  setProg(SES.qs.length, SES.qs.length);
  if (SES.qs.length >= 8 && SES.ko === 0) earn('perfect');
  S.xp += 20; SES.xp += 20; save(); paintTop();
  const pct = SES.qs.length ? Math.round(100 * SES.ok / SES.qs.length) : 0;
  endScreen({ ok: SES.ok, ko: SES.ko, koLabel: 'Wrong', xp: SES.xp, misses: SES.misses, total: SES.qs.length, title: pct >= 80 ? 'Excellent! ' + pct + '%' : pct >= 50 ? 'Good job! ' + pct + '%' : 'Keep going! ' + pct + '%', big: pct >= 80 ? '🏮' : pct >= 50 ? '👍' : '💪', good: pct >= 60 });
}
function endScreen(o) {
  const uniq = []; const seen = new Set(); (o.misses || []).forEach(w => { if (!seen.has(w.id)) { seen.add(w.id); uniq.push(w); } });
  let h = '<div class="endcard"><div class="big">' + (o.big || '🎉') + '</div><h2>' + esc(o.title) + '</h2><p class="note">' + o.total + ' word' + (o.total === 1 ? '' : 's') + ' · +20 XP bonus for finishing</p>' +
    '<div class="sc"><div><b>' + o.ok + '</b><span>Correct</span></div><div><b>' + o.ko + '</b><span>' + esc(o.koLabel) + '</span></div><div><b>+' + o.xp + '</b><span>XP</span></div></div>';
  if (uniq.length) h += '<h2 style="font-size:14px;text-align:left;margin:18px 2px 6px">Review these</h2><div class="miss">' + uniq.slice(0, 12).map(w => '<div><span class="hz">' + esc(w.h) + '</span><span style="color:var(--red)">' + esc(w.p) + '</span><span class="note">' + esc(w.en) + '</span></div>').join('') + '</div>';
  h += '</div>';
  body(h); foot('<button class="btn" data-act="finish">Done</button><button class="btn primary" data-act="more">Study again</button>');
  if (o.good !== false) confetti(130);
}

/* ---------- confetti ---------- */
function confetti(n) {
  const c = $('#confetti'); if (!c) return;
  c.hidden = false; c.width = window.innerWidth; c.height = window.innerHeight;
  const ctx = c.getContext('2d'), cols = ['#c8312b', '#e6574d', '#c9a227', '#f4e6b8', '#ffffff', '#9e1f1a'];
  const ps = Array.from({ length: n || 120 }, () => ({ x: c.width / 2 + (Math.random() - .5) * 60, y: c.height * .35, vx: (Math.random() - .5) * 11, vy: -Math.random() * 12 - 3, s: 5 + Math.random() * 7, r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  (function f(t) {
    ctx.clearRect(0, 0, c.width, c.height);
    ps.forEach(p => { p.vy += .35; p.x += p.vx; p.y += p.vy; p.r += p.vr; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * .6); ctx.restore(); });
    if (t - t0 < 2400) requestAnimationFrame(f); else { ctx.clearRect(0, 0, c.width, c.height); c.hidden = true; }
  })(t0);
}


/* =====================================================================
   EXAM PRACTICE (mirrors the midterm: match · fill in · rearrange · write)
   ===================================================================== */
const VOWRE = /[aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+/g;
const PUNCT_RE = /[，。？！、；：“”‘’"'…,.?!;:()（）\s]/g;
function segment(w) {
  if (w._seg !== undefined) return w._seg;
  let res = null;
  try {
    const hz = Array.from(w.h.replace(PUNCT_RE, ''));
    if (hz.length && hz.every(c => /[\u4e00-\u9fff]/.test(c))) {
      const toks = w.p.replace(/[,.?!;:，。？！]/g, ' ').split(/\s+/).filter(Boolean);
      const counts = toks.map(t => { let n = 0; t.normalize('NFC').toLowerCase().split(/[’']/).forEach(pt => { const m = pt.match(VOWRE); if (m) n += m.length; }); return n; });
      if (counts.reduce((a, b) => a + b, 0) === hz.length && toks.length >= 3) {
        let i = 0;
        res = toks.map((t, k) => { const h = hz.slice(i, i + counts[k]).join(''); i += counts[k]; return { h, p: t.toLowerCase() }; });
      }
    }
  } catch (e) { res = null; }
  w._seg = res; return res;
}
function openExamSheetKeep() { const sc = $('#exScope'); if (sc) EX.scope = sc.value; openExamSheet(); }
function openExamSheet() {
  const topicOpts = '<option value="all">All course vocabulary</option>' + TOPICS.filter(t => !t.bonus && TW[t.id].length).map(t => '<option value="' + t.id + '"' + (EX.scope === t.id ? ' selected' : '') + '>' + esc(t.icon + '  ' + t.name) + '</option>').join('');
  const kinds = [['mock', 'Mock'], ['match', 'Match'], ['fill', 'Fill in'], ['order', 'Order'], ['write', 'Write']];
  const desc = { mock: 'A mini exam: 1 matching round, 3 fill-in-the-blank and 3 sentence-ordering questions.', match: 'Match each word with its pinyin (exam part 1).', fill: 'Choose the right word to complete the sentence (exam part 2).', order: 'Rearrange the words to make a correct sentence (exam part 3).', write: 'Write a short composition about yourself and your family (exam part 5), with a checklist of key patterns.' };
  openSheetKeep('<h3>📝 Exam practice · 题型</h3><div class="sub">Practice the same question types as the midterm.</div>' +
    '<span class="field">Question type</span><div class="seg" id="segExam">' + kinds.map(k => '<button data-x="' + k[0] + '" class="' + (EX.kind === k[0] ? 'on' : '') + '">' + k[1] + '</button>').join('') + '</div>' +
    '<div class="note" style="margin-top:6px" id="exDesc">' + desc[EX.kind] + '</div>' +
    '<span class="field">Vocabulary to use</span><select class="inp" id="exScope">' + topicOpts + '</select>' +
    '<div class="row" style="margin-top:14px"><button class="btn primary grow" data-act="xstart">Start</button></div>');
}
const EX = { kind: 'mock', scope: 'all' };

function startExam() {
  const words = EX.scope === 'all' ? CORE : TW[EX.scope];
  const sents = words.filter(w => w.k === 'p' && w.en && (() => { const s = segment(w); return s && s.length <= 9; })());
  const singles = words.filter(w => w.k !== 'p' && /^[\u4e00-\u9fff]{1,4}$/.test(w.h));
  const needS = EX.kind === 'fill' || EX.kind === 'order' || EX.kind === 'mock', needM = EX.kind === 'match' || EX.kind === 'mock';
  if (needS && sents.length < 4) { toast('Not enough sentences in this topic yet — try “All course vocabulary”'); return; }
  if (needM && singles.length < 6) { toast('Not enough words in this topic for matching — try “All course vocabulary”'); return; }
  let qs = [];
  const rep = (t, n) => { for (let i = 0; i < n; i++) qs.push({ t }); };
  if (EX.kind === 'mock') { rep('match', 1); rep('fill', 3); rep('order', 3); }
  else if (EX.kind === 'match') rep('match', 3); else if (EX.kind === 'fill') rep('fill', 8); else if (EX.kind === 'order') rep('order', 6); else rep('write', 1);
  closeSheet();
  SES = { kind: 'exam', qs, i: 0, ok: 0, ko: 0, xp: 0, misses: [], sents, singles, ans: false, usedS: new Set(), usedM: new Set(),
    restart: () => { closeSession(); startExam(); } };
  setTimeout(() => { openSession('Exam practice'); examQ(); }, 190);
}
function pickSentence() {
  let c = SES.sents.filter(w => !SES.usedS.has(w.id)); if (!c.length) { SES.usedS.clear(); c = SES.sents.slice(); }
  const w = c[Math.floor(Math.random() * c.length)]; SES.usedS.add(w.id); return w;
}
function examQ() {
  const q = SES.qs[SES.i]; if (!q) return examEnd();
  SES.ans = false; SES.curWord = null; setProg(SES.i, SES.qs.length);
  const head = (t, d) => '<div class="q-lab">Part ' + d + ' · ' + t + '</div>';
  if (q.t === 'order') {
    const w = pickSentence(), seg = segment(w); SES.curWord = w; SES.cur = { w, seg, bank: shuffle(seg.map((t, i) => i)), placed: [] };
    if (seg.length > 1 && SES.cur.bank.every((v, i) => v === i)) SES.cur.bank.reverse();
    body(head('Rearrange the words to make a sentence', 3) + '<div class="q-prompt"><div class="txt" style="font-size:19px">' + esc(w.en) + '</div></div><div class="ansline" id="oa"></div><div class="bank" id="ob"></div><div id="qx"></div>');
    foot('<button class="btn" data-act="xclear">Clear</button><button class="btn primary" data-act="xcheck">Check</button>');
    paintOrder();
  } else if (q.t === 'fill') {
    const w = pickSentence(), seg = segment(w); SES.curWord = w;
    const cand = seg.map((t, i) => i).filter(i => seg[i].h.length <= 4);
    const bi = cand[Math.floor(Math.random() * cand.length)], right = seg[bi];
    const pool = []; SES.sents.forEach(s => (segment(s) || []).forEach(t => { if (t.h !== right.h && !pool.some(x => x.h === t.h) && t.h.length === right.h.length) pool.push(t); }));
    let dis = shuffle(pool).slice(0, 2);
    if (dis.length < 2) { const more = []; SES.sents.forEach(s => (segment(s) || []).forEach(t => { if (t.h !== right.h && !dis.some(x => x.h === t.h) && !more.some(x => x.h === t.h)) more.push(t); })); dis = dis.concat(shuffle(more).slice(0, 2 - dis.length)); }
    const opts = shuffle([right].concat(dis));
    SES.cur = { w, seg, bi, opts, right };
    const sent = seg.map((t, i) => i === bi ? '（　　）' : t.h).join(' ');
    const py = seg.map((t, i) => i === bi ? '（ ）' : t.p).join(' ');
    body(head('Fill in the blank with the proper word', 2) + '<div class="q-prompt"><div class="hz" style="font-size:' + hzSize(w.h.replace(PUNCT_RE, ''), 40) + 'px">' + esc(sent) + '</div><div class="py">' + esc(py) + '</div><div class="note" style="margin-top:8px">' + esc(w.en) + '</div></div>' +
      '<div class="opts' + (opts.some(o => o.h.length > 3) ? ' one' : '') + '">' + opts.map((o, i) => '<button class="opt hzopt" data-xi="' + i + '">' + esc(o.h) + '<small>' + esc(o.p) + '</small></button>').join('') + '</div><div id="qx"></div>');
    foot('');
  } else if (q.t === 'match') {
    const pool = shuffle(SES.singles.filter(w => !SES.usedM.has(w.id))); let pick = [];
    const seenP = new Set(), seenH = new Set();
    for (const w of (pool.length >= 6 ? pool : shuffle(SES.singles.slice()))) { if (seenP.has(w.np) || seenH.has(w.h)) continue; seenP.add(w.np); seenH.add(w.h); pick.push(w); if (pick.length === 6) break; }
    pick.forEach(w => SES.usedM.add(w.id));
    SES.cur = { pick, left: shuffle(pick.slice()), right: shuffle(pick.slice()), sel: null, done: new Set(), bad: new Set() };
    body(head('Match the words with the pinyin', 1) + '<div class="xcols"><div id="ml"></div><div id="mr"></div></div><div id="qx"></div>'); foot('');
    paintMatch();
  } else {
    const saved = (() => { try { return localStorage.getItem('mp_writing_v1') || ''; } catch (e) { return ''; } })();
    SES.cur = {};
    body(head('Write a short composition', 5) + '<div class="q-prompt"><div class="txt" style="font-size:19px">Introduce yourself and your family. You can make up the jobs.</div>' +
      '<div class="note" style="margin-top:8px">Model: 我叫… 我是…留学生。我家有…口人：爸爸……。我爸爸是…，妈妈是…，哥哥/姐姐/弟弟/妹妹是…</div></div>' +
      '<textarea class="inp" id="wr" style="min-height:150px;font-size:18px" placeholder="在这里写……" spellcheck="false">' + esc(saved) + '</textarea>' +
      '<div class="hintline">Checklist (ticks automatically as you write):</div><div class="tiles" id="wl"></div>');
    foot('<button class="btn primary" data-act="xwrite">Finish</button>'); paintWrite();
  }
}
function paintOrder() {
  const c = SES.cur, seg = c.seg;
  $('#oa').innerHTML = c.placed.length ? c.placed.map(i => '<button class="tile" data-ot="a' + i + '"><small>' + esc(seg[i].p) + '</small>' + esc(seg[i].h) + '</button>').join('') : '<span class="note">Tap the words below in the right order</span>';
  $('#ob').innerHTML = c.bank.map(i => '<button class="tile" data-ot="b' + i + '"><small>' + esc(seg[i].p) + '</small>' + esc(seg[i].h) + '</button>').join('');
}
function orderTap(k) {
  const c = SES.cur; if (!c || SES.ans) return; const i = +k.slice(1);
  if (k[0] === 'b') { c.bank = c.bank.filter(x => x !== i); c.placed.push(i); } else { c.placed = c.placed.filter(x => x !== i); c.bank.push(i); }
  paintOrder();
}
function examCheck() {
  if (SES.ans) return; const q = SES.qs[SES.i]; if (q.t !== 'order') return;
  const c = SES.cur; if (c.bank.length) { toast('Place all the words first'); return; }
  const got = c.placed.map(i => c.seg[i].h).join(''), want = c.seg.map(t => t.h).join('');
  examResolve(got === want, got === want ? '' : 'You wrote: ' + c.placed.map(i => c.seg[i].h).join(' '), c.w);
}
function examPick(i) {
  if (SES.ans) return; const c = SES.cur, ok = c.opts[i].h === c.right.h;
  $$('#sbody .opt').forEach((b, k) => { if (c.opts[k].h === c.right.h) b.classList.add('good'); else if (k === i) b.classList.add('bad'); b.disabled = true; });
  examResolve(ok, ok ? '' : 'You chose: ' + c.opts[i].h, c.w);
}
function paintMatch() {
  const c = SES.cur;
  $('#ml').innerHTML = c.left.map(w => '<button class="tile hzt' + (c.done.has(w.id) ? ' good' : '') + (c.sel === w.id ? ' sel' : '') + '" data-ms="l" data-id="' + esc(w.id) + '"' + (c.done.has(w.id) ? ' disabled' : '') + '>' + esc(w.h) + '</button>').join('');
  $('#mr').innerHTML = c.right.map(w => '<button class="tile' + (c.done.has(w.id) ? ' good' : '') + '" data-ms="r" data-id="' + esc(w.id) + '"' + (c.done.has(w.id) ? ' disabled' : '') + '>' + esc(w.p) + '</button>').join('');
}
function matchTap(side, id, el) {
  const c = SES.cur; if (!c || SES.ans) return;
  if (side === 'l') { c.sel = id; paintMatch(); return; }
  if (!c.sel) { toast('Tap a character first'); return; }
  if (c.sel === id) { c.done.add(id); c.sel = null; paintMatch(); if (c.done.size === c.pick.length) matchEnd(); }
  else { c.bad.add(c.sel); c.bad.add(id); el.classList.add('bad'); const keep = c.sel; setTimeout(() => { c.sel = null; if (SES && SES.cur === c) paintMatch(); }, 380); }
}
function matchEnd() {
  const c = SES.cur; SES.ans = true; let gain = 0, wrong = 0;
  c.pick.forEach(w => { const ok = !c.bad.has(w.id); gain += gradeWord(w, ok, false); if (ok) SES.ok++; else { SES.ko++; wrong++; SES.misses.push(w); } });
  SES.xp += gain;
  $('#qx').innerHTML = '<div class="answer"><div class="verdict ' + (wrong ? 'ko' : 'ok') + '">' + (wrong ? '✗ ' + wrong + ' word' + (wrong > 1 ? 's' : '') + ' needed another try' : '✓ All matched') + '</div>' +
    c.pick.map(w => '<div class="mrow"><span class="hz">' + esc(w.h) + '</span><span style="color:var(--red);font-weight:600">' + esc(w.p) + '</span><span class="note grow">' + esc(w.en) + '</span><button class="icon-btn" style="width:34px;height:34px;font-size:15px" data-act="wspeak" data-id="' + esc(w.id) + '">🔊</button></div>').join('') + '</div>';
  foot('<button class="btn primary" data-act="xcont" id="contBtn">' + (SES.i + 1 >= SES.qs.length ? 'Finish' : 'Continue') + '</button>'); SES.t0 = Date.now();
  setTimeout(() => { try { $('#qx').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); const b = $('#contBtn'); if (b) b.focus({ preventScroll: true }); } catch (e) { } }, 60);
}
function examResolve(ok, sub, w) {
  SES.ans = true; SES.curWord = w;
  let gain = gradeWord(w, ok, false); if (ok) SES.ok++; else { SES.ko++; SES.misses.push(w); } SES.xp += gain;
  const cur = SES.cur, q = SES.qs[SES.i];
  if (q.t === 'order') { $$('#ob .tile,#oa .tile').forEach(b => b.disabled = true); }
  $('#qx').innerHTML = answerHTML(w, { verdict: { ok, sub } });
  foot('<button class="btn primary" data-act="xcont" id="contBtn">' + (SES.i + 1 >= SES.qs.length ? 'Finish' : 'Continue') + '</button>');
  SES.t0 = Date.now(); if (S.set.auto) speak(w.h);
  setTimeout(() => { try { $('#qx').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); const b = $('#contBtn'); if (b) b.focus({ preventScroll: true }); } catch (e) { } }, 60);
}
const WRITE_CHECK = [['我叫', /我叫/], ['我是…留学生', /留学生/], ['我家有…口人', /我家有.{0,4}口人/], ['爸爸', /爸爸/], ['妈妈', /妈妈/], ['…是… (jobs)', /(爸爸|妈妈|哥哥|姐姐|弟弟|妹妹)是/], ['也 / 都', /[也都]/], ['的', /的/]];
function paintWrite() {
  const t = ($('#wr') || {}).value || '';
  $('#wl').innerHTML = WRITE_CHECK.map(c => '<span class="tile' + (c[1].test(t) ? ' good' : '') + '" style="min-width:0">' + (c[1].test(t) ? '✓ ' : '') + esc(c[0]) + '</span>').join('');
  try { localStorage.setItem('mp_writing_v1', t); } catch (e) { }
}
function examWriteFinish() {
  const t = $('#wr').value, hit = WRITE_CHECK.filter(c => c[1].test(t)).length;
  if (t.replace(/\s/g, '').length < 20) { toast('Write a little more first (at least 20 characters)'); return; }
  const gain = 15 + hit * 3; S.xp += gain; SES.xp += gain; SES.ok = hit; SES.ko = WRITE_CHECK.length - hit; save(); paintTop(); earn('first');
  endScreen({ ok: hit, ko: WRITE_CHECK.length - hit, koLabel: 'Missing', xp: SES.xp, misses: [], total: WRITE_CHECK.length, title: 'Composition saved · ' + hit + '/' + WRITE_CHECK.length + ' patterns', big: '✍️', good: hit >= 5 });
}
function examNext() {
  if (!SES || !SES.ans || Date.now() - (SES.t0 || 0) < 250) return;
  SES.i++; if (SES.i >= SES.qs.length) examEnd(); else examQ();
}
function examEnd() {
  setProg(SES.qs.length, SES.qs.length);
  const total = SES.ok + SES.ko, pct = total ? Math.round(100 * SES.ok / total) : 0;
  if (total >= 8 && SES.ko === 0) earn('perfect');
  S.xp += 20; SES.xp += 20; save(); paintTop();
  endScreen({ ok: SES.ok, ko: SES.ko, koLabel: 'Wrong', xp: SES.xp, misses: SES.misses, total, title: pct >= 80 ? 'Exam ready! ' + pct + '%' : pct >= 50 ? 'Getting there! ' + pct + '%' : 'Keep practising! ' + pct + '%', big: pct >= 80 ? '🏮' : pct >= 50 ? '📝' : '💪', good: pct >= 60 });
}

/* =====================================================================
   EVENTS
   ===================================================================== */
document.addEventListener('click', e => {
  const tile = e.target.closest('.tile');
  if (tile && SES && SES.kind === 'exam') {
    if (tile.dataset.ot) { orderTap(tile.dataset.ot); return; }
    if (tile.dataset.ms) { matchTap(tile.dataset.ms, tile.dataset.id, tile); return; }
  }
  const xo = e.target.closest('.opt');
  if (xo && xo.dataset.xi !== undefined && SES && SES.kind === 'exam') { examPick(+xo.dataset.xi); return; }
  const xs = e.target.closest('#segExam button[data-x]');
  if (xs) { EX.kind = xs.dataset.x; openExamSheetKeep(); return; }
  const opt = e.target.closest('.opt');
  if (opt && opt.dataset.i !== undefined) { quizPick(+opt.dataset.i); return; }
  const el = e.target.closest('[data-act],[data-topic],[data-word],[data-tab],[data-m],[data-q],[data-s]');
  if (!el) { if (e.target.id === 'scrim') closeSheet(); return; }
  if (el.dataset.tab) { showTab(el.dataset.tab); return; }
  if (el.dataset.topic) { openTopic(el.dataset.topic); return; }
  if (el.dataset.word) { openWord(el.dataset.word); return; }
  if (el.dataset.m && el.parentElement.id === 'segMode') { TS.mode = el.dataset.m; renderTopicSheet(); return; }
  if (el.dataset.q && el.parentElement.id === 'segQuiz') { TS.quiz = el.dataset.q; renderTopicSheet(); return; }
  if (el.dataset.s && el.parentElement.id === 'dfil') { DS.status = el.dataset.s; DS.page = 1; $$('#dfil button').forEach(b => b.classList.toggle('on', b === el)); renderDictList(); return; }
  const a = el.dataset.act; if (!a) return;
  switch (a) {
    case 'daily': startDaily(); break;
    case 'exam': openExamSheet(); break;
    case 'xstart': { const sc = $('#exScope'); if (sc) EX.scope = sc.value; startExam(); break; }
    case 'xcont': examNext(); break;
    case 'xcheck': examCheck(); break;
    case 'xclear': if (SES && SES.cur && SES.cur.seg && !SES.ans) { SES.cur.bank = SES.cur.bank.concat(SES.cur.placed); SES.cur.placed = []; paintOrder(); } break;
    case 'xwrite': examWriteFinish(); break;
    case 'tstart': startFromTopic(false); break;
    case 'tall': startFromTopic(true); break;
    case 'nm': TS.newN = Math.max(1, TS.newN - 5 || 5); if (TS.newN < 5) TS.newN = 5; $('#newN').textContent = TS.newN; break;
    case 'np': TS.newN = Math.min(50, TS.newN + 5); $('#newN').textContent = TS.newN; break;
    case 'tbrowse': { const id = TS.tid; closeSheet(); DS.topic = id; DS.status = 'all'; DS.q = ''; DS.page = 1; showTab('dict'); break; }
    case 'reveal': flashReveal(); break;
    case 'good': flashGrade(true); break;
    case 'bad': flashGrade(false); break;
    case 'undo': padUndo(); break;
    case 'clear': padClear(); break;
    case 'speak': if (SES && SES.curWord) speak(SES.curWord.h); break;
    case 'wspeak': { const w = BYID.get(el.dataset.id); if (w) speak(w.h); break; }
    case 'animate': hwAnimate(); break;
    case 'trace': hwTrace(); break;
    case 'qcheck': quizCheck(); break;
    case 'cont': quizNext(); break;
    case 'sx': if (SES && ((SES.done || 0) > 0 || (SES.i || 0) > 0) && !window.confirm('Leave this session? Your answers so far are saved.')) break; closeSession(); break;
    case 'finish': closeSession(); break;
    case 'more': if (SES && SES.restart) SES.restart(); break;
    case 'dmore': DS.page++; renderDictList(); break;
    case 'wlearn': { const w = BYID.get(el.dataset.id); if (w) { const p = P(w.id), t = today(); p.b = Math.max(p.b, 4); p.d = t + INTERVALS[p.b]; save(); paintTop(); checkBadges(); closeSheet(); if (TAB === 'dict') renderDictList(); else showTab(TAB); toast('Marked as learned'); } break; }
    case 'wreset': { const w = BYID.get(el.dataset.id); if (w) { delete S.p[w.id]; save(); paintTop(); closeSheet(); if (TAB === 'dict') renderDictList(); else showTab(TAB); toast('Progress reset for this word'); } break; }
    case 'autopy': { const h = $('#ah').value.trim(); if (!h) { toast('Type the character(s) first'); break; } autoPinyin(h).then(p => { if (p) $('#ap').value = p; else toast('Could not generate pinyin offline — please type it'); }); break; }
    case 'addone': addOne(); break;
    case 'addbulk': addBulk(); break;
    case 'delcustom': { const c = loadCustom(); c.splice(+el.dataset.i, 1); saveCustom(c); prepare(DATA); paintTop(); renderAdd(); break; }
    case 'copyexp': { const t = $('#exp').textContent; (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copied ✓')).catch(() => { const r = document.createRange(); r.selectNodeContents($('#exp')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Selected — press Copy in the menu'); }); break; }
    case 'checkdata': checkData(); break;
    case 'dlstrokes': downloadStrokes(); break;
    case 'testvoice': speak('你好，欢迎来到汉语之路'); break;
    case 'enableReminder': enableDailyReminder(); break;
    case 'disableReminder': disableDailyReminder(); break;
    case 'testReminder': testDailyReminder(); break;
    case 'bkdl': { const blob = new Blob([JSON.stringify(backupObj())], { type: 'application/json' }); const u = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = u; l.download = 'mandarin-path-backup-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); break; }
    case 'bkcopy': { const t = JSON.stringify(backupObj()); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Backup copied ✓')).catch(() => { $('#bktxt').value = t; $('#bktxt').select(); toast('Copy the text from the box'); }); break; }
    case 'bkrestore': { try { restoreObj(JSON.parse($('#bktxt').value)); toast('✓ Backup restored'); } catch (x) { toast('That doesn’t look like a valid backup'); } break; }
    case 'resetall': if (window.confirm('Erase ALL progress, XP and trophies? This cannot be undone.')) { S = clone(DEF); save(); paintTop(); renderMe(); toast('Progress reset'); } break;
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'wr') { paintWrite(); return; }
  if (e.target.id === 'dq') { DS.q = e.target.value; DS.page = 1; renderDictList(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'dt') { DS.topic = t.value; DS.page = 1; renderDictList(); return; }
  if (t.id === 'tsPhr') { TS.phrases = t.checked; renderTopicSheet(); return; }
  if (t.id === 'bkfile') { const f = t.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { try { restoreObj(JSON.parse(r.result)); toast('✓ Backup restored'); } catch (x) { toast('That file is not a valid backup'); } }; r.readAsText(f); return; }
  if (t.dataset && t.dataset.set) {
    const k = t.dataset.set; S.set[k] = t.type === 'checkbox' ? t.checked : Number(t.value); save();
    if (k === 'goal') paintTop();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target && e.target.id === 'qin' && !e.isComposing) { e.preventDefault(); quizCheck(); }
});
$('#updBtn').addEventListener('click', () => location.reload());

/* =====================================================================
   INIT
   ===================================================================== */
async function init() {
  try { prepare(await fetchData()); }
  catch (e) { $('#loading').innerHTML = '<div style="padding:24px"><div class="seal" style="margin:0 auto 12px">汉</div><b>Could not load the vocabulary.</b><p class="note">Open the app once with an internet connection and try again.</p><button class="btn primary" onclick="location.reload()">Retry</button></div>'; return; }
  paintTop(); showTab('learn');
  $('#loading').remove();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) $('#updateBar').hidden = false; });
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
}
init();
})();
