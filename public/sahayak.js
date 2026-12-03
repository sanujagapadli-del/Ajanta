// Ajanta Sahayak — in-app help panel (2026-12-03).
// Loaded by app.html only for logins with ME.sahayak. Everything is drawn inside a
// shadow root, so ERP styles can't reach it and its styles can't leak out.
// Answers come from window.FMS_FLOWS (fms-flows.js), window.SAHAYAK_KB
// (sahayak-kb.js) and admin notes (/api/sahayak/notes); status from
// /api/sahayak/lookup and /api/sahayak/my-pending. All text goes in via
// textContent — nothing from data or the user is ever parsed as HTML.
(function () {
  'use strict';
  if (window.Sahayak) return;

  const MAX_MSGS = 80;
  const MAX_Q = 300;
  const FETCH_MS = 12000;
  // Phones, also turned sideways (wide but short touch screen): full-screen panel.
  const PHONE_MQ = '(max-width: 768px), (max-height: 500px) and (pointer: coarse)';
  const MOBILE = () => window.matchMedia(PHONE_MQ).matches;

  let me = null;
  let shadow, el = {};
  let state = { chatId: '', msgs: [], awaiting: '' };
  let kb = null; // { docs, vocab, idf }
  let kbLoading = null;
  let lastFocus = null;
  let busy = false;

  // ── small helpers ──
  const KB = () => window.SAHAYAK_KB || { text: {}, chips: [], synonyms: [], stop: [], guides: [] };
  const storeKey = () => 'sahayak_chat_' + (me && me.id);
  const newChatId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const now = () => Date.now();
  const timeLabel = t => { const d = new Date(t); return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); };
  function T(key, lang, vars) {
    const v = (KB().text || {})[key] || {};
    let s = (lang === 'en' && v.en) || v.hi || '';
    Object.entries(vars || {}).forEach(([k, val]) => { s = s.split('{' + k + '}').join(String(val)); });
    return s;
  }
  function h(tag, attrs, kids) {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'on') Object.entries(v).forEach(([ev, fn]) => n.addEventListener(ev, fn));
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(c => c && n.appendChild(c));
    return n;
  }
  function currentPage() {
    const p = document.querySelector('.page.active');
    return p && p.id ? p.id.replace(/^page-/, '') : 'dashboard';
  }
  function pageTitle(p) {
    try { if (typeof pageTitles !== 'undefined' && pageTitles[p]) return pageTitles[p]; } catch (e) { /* not on this build */ }
    return p;
  }
  async function api(url, opts) {
    if (!navigator.onLine) { const e = new Error('offline'); e.offline = true; throw e; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_MS);
    try {
      const r = await fetch(url, Object.assign({ credentials: 'same-origin', signal: ctrl.signal }, opts || {}));
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(body.error || ('HTTP ' + r.status)); e.status = r.status; e.body = body; throw e; }
      return body;
    } finally { clearTimeout(timer); }
  }
  function logQ(kind, question, answerRef, answered) {
    api('/api/sahayak/log', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: state.chatId, page: currentPage(), kind, question: String(question).slice(0, 500), answerRef: answerRef || '', answered: answered !== false })
    }).catch(() => { /* logging never blocks the chat */ });
  }

  // ── language: plain English question → English fixed replies, else Hinglish ──
  const HINGLISH = /\b(kaise|kese|kya|kyu|kyun|hai|hain|ka|ki|ke|ko|me|mein|mera|meri|mere|karna|karein|kar|nahi|nhi|batao|bataiye|samjhao|wala|wali|kab|kaun|kahan|abhi|kaam)\b/i;
  function langOf(q) {
    if (/[ऀ-ॿ]/.test(q)) return 'hi';
    if (HINGLISH.test(q)) return 'hi';
    return /\b(how|what|why|when|where|who|which|my|the|is|are|can|do|does|please|show|explain)\b/i.test(q) ? 'en' : 'hi';
  }

  // ── search ──
  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  let synMap = null, stopSet = null;
  function canon(t) {
    if (!synMap) {
      synMap = new Map();
      (KB().synonyms || []).forEach(g => g.forEach(w => { norm(w).split(' ').forEach(x => x && synMap.set(x, norm(g[0]))); }));
      stopSet = new Set((KB().stop || []).map(norm));
    }
    if (synMap.has(t)) return synMap.get(t);
    if (/^[a-z]{5,}s$/.test(t) && !t.endsWith('ss')) { const s = t.slice(0, -1); return synMap.get(s) || s; }
    return t;
  }
  function tokens(s) {
    canon('');
    return norm(s).split(' ').filter(t => t && !stopSet.has(t) && (t.length > 1 || /\d/.test(t))).map(canon);
  }
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i), prev2 = prev;
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        // two swapped letters ("cancle") count as one mistake
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  function sim(q, v) {
    if (q === v) return 1;
    if (/^\d+$/.test(q) || /^\d+$/.test(v)) return 0;
    if (q.length >= 4 && v.length >= 4 && (v.startsWith(q) || q.startsWith(v))) return 0.8;
    if (q.length >= 4 && lev(q, v, 1) <= 1) return 0.7;
    if (q.length >= 7 && lev(q, v, 2) <= 2) return 0.55;
    return 0;
  }

  function addDoc(docs, d) {
    const tf = new Map();
    const put = (txt, w) => tokens(txt).forEach(t => tf.set(t, (tf.get(t) || 0) + w));
    put(d.title, 3); put(d.keywords || '', 2); put(d.body || '', 1);
    d.tf = tf;
    d.titleSet = new Set(tokens(d.title));
    docs.push(d);
  }
  function buildKb(flows, notes) {
    const docs = [];
    (flows || []).forEach(f => {
      const short = String(f.title || '').split('(')[0].trim();
      addDoc(docs, { id: 'flow:' + f.key, kind: 'flow', flow: f, page: f.page, title: f.title, keywords: 'steps flow kaise chalta process ' + short,
        body: [f.summary].concat((f.steps || []).map(s => s.name)).filter(Boolean).join(' ') });
      if (f.start) {
        addDoc(docs, { id: 'flow:' + f.key + ':start', kind: 'start', flow: f, page: f.page, title: short + ': naya kaise shuru karein',
          keywords: 'naya new banana banaye shuru start form bharna', body: [f.start.who].concat(f.start.fill || [], f.start.notes || []).join(' ') });
      }
      (f.steps || []).forEach(s => {
        addDoc(docs, { id: 'flow:' + f.key + ':s' + s.no, kind: 'step', flow: f, step: s, page: f.page,
          title: short + ' Step ' + s.no + ': ' + s.name, keywords: 'step ' + s.no + ' doer kaun kab',
          body: [s.doer, s.due, s.fill, s.only].concat(s.cond || []).filter(Boolean).join(' ') });
      });
      (f.rules || []).forEach((r, i) => {
        addDoc(docs, { id: 'flow:' + f.key + ':r' + i, kind: 'rule', flow: f, rule: r, page: f.page, title: short + ': niyam', keywords: 'rule niyam', body: r });
      });
    });
    (KB().guides || []).forEach((g, i) => {
      addDoc(docs, { id: 'guide:' + (g.page || 'general') + ':' + i, kind: 'guide', guide: g, page: g.page || '', title: g.title || '', keywords: g.keywords || '', body: [g.text].concat(g.steps || []).join(' ') });
    });
    (notes || []).forEach(n => {
      addDoc(docs, { id: 'note:' + n.id, kind: 'note', note: n, page: n.page || '', title: n.question, keywords: n.keywords || '', body: n.answer });
    });
    const df = new Map();
    docs.forEach(d => d.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
    const idf = new Map();
    df.forEach((n, t) => idf.set(t, Math.log(1 + docs.length / n)));
    return { docs, vocab: Array.from(df.keys()), idf };
  }
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src));
      document.head.appendChild(s);
    });
  }
  function ensureKb() {
    if (kb) return Promise.resolve(kb);
    if (kbLoading) return kbLoading;
    const flowsP = window.FMS_FLOWS ? Promise.resolve(window.FMS_FLOWS)
      : (typeof fmsFlowsReady === 'function' ? fmsFlowsReady() : loadScript('/fms-flows.js?v=4').then(() => window.FMS_FLOWS));
    const notesP = api('/api/sahayak/notes').then(r => r.notes || []).catch(() => []);
    kbLoading = Promise.all([flowsP.catch(() => []), notesP]).then(([flows, notes]) => {
      kb = buildKb(flows || [], notes);
      kbLoading = null;
      return kb;
    });
    return kbLoading;
  }
  function search(q, page) {
    const qt = Array.from(new Set(tokens(q)));
    if (!qt.length || !kb) return [];
    const matches = qt.map(t => {
      const m = [];
      kb.vocab.forEach(v => { const s = sim(t, v); if (s) m.push([v, s]); });
      return m;
    });
    const scored = [];
    kb.docs.forEach(d => {
      let score = 0, hit = 0, inTitle = 0;
      matches.forEach(m => {
        let best = 0, title = false;
        m.forEach(([v, s]) => {
          const w = d.tf.get(v);
          if (!w) return;
          const val = s * kb.idf.get(v) * Math.sqrt(Math.min(w, 9));
          if (val > best) { best = val; title = s >= 0.8 && d.titleSet.has(v); }
        });
        if (best) { score += best; hit++; if (title) inTitle++; }
      });
      if (!hit) return;
      const cover = hit / qt.length;
      if (cover < (qt.length <= 2 ? 1 : 0.6)) return;
      let final = score * (0.4 + cover) * (1 + 0.6 * inTitle / qt.length); // words found in the title count more
      if (page && d.page === page) final *= 1.25;
      if (d.kind === 'note') final *= 1.15; // admin's own answers win ties
      scored.push({ d, score: final, cover });
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.filter(s => s.score >= 2.2).slice(0, 3);
  }

  // ── intent checks (whole words / phrases) ──
  function hasAny(q, list) {
    const n = ' ' + norm(q) + ' ';
    return (list || []).some(w => { const x = norm(w); return x && n.includes(' ' + x + ' '); });
  }
  // Blocked topics also catch longer forms of a word ("salaries", "profitable").
  function isBlocked(q) {
    const list = KB().blockedWords || [];
    if (hasAny(q, list)) return true;
    const words = norm(q).split(' ');
    return list.some(w => { const x = norm(w); return x.length >= 5 && !x.includes(' ') && words.some(t => t.startsWith(x.endsWith('y') ? x.slice(0, -1) : x)); });
  }
  const REF_RE = /\b(ord(?:er)?|po|c|complaint)[\s\-_#.:]*0*(\d{1,6})(?:-(\d{1,3}))?\b/i;
  function findRef(q) {
    const m = String(q).match(REF_RE);
    if (!m) return null;
    const p = m[1].toLowerCase();
    // "order 2 din me…" is not Ord-0002: with only a space between, need 3+ digits.
    const sep = m[0].slice(m[1].length).match(/^[\s\-_#.:]*/)[0];
    if (sep.length && !/[-_#.:]/.test(sep) && m[0].replace(/\D/g, '').length < 3) return null;
    const pre = p.startsWith('ord') ? 'Ord' : p === 'po' ? 'PO' : 'C';
    const pad = pre === 'C' ? String(Number(m[2])) : String(Number(m[2])).padStart(4, '0');
    return pre + '-' + pad + (m[3] ? '-' + Number(m[3]) : '');
  }

  // ── answer builders: a reply is a list of parts, drawn by drawParts ──
  function docParts(d, lang) {
    const parts = [];
    if (d.kind === 'flow') return flowParts(d.flow, lang);
    if (d.kind === 'start') {
      parts.push({ t: 'title', text: d.title });
      if (d.flow.start.who) parts.push({ t: 'text', text: 'Kaun: ' + d.flow.start.who });
      if ((d.flow.start.fill || []).length) parts.push({ t: 'list', items: d.flow.start.fill });
      if ((d.flow.start.notes || []).length) parts.push({ t: 'list', items: d.flow.start.notes });
    } else if (d.kind === 'step') {
      const s = d.step;
      parts.push({ t: 'title', text: d.title });
      parts.push({ t: 'list', items: [s.doer && 'Doer: ' + s.doer, s.due && 'Samay: ' + s.due, s.fill && 'Bharna: ' + s.fill, s.only && 'Kab: ' + s.only].filter(Boolean).concat(s.cond || []) });
    } else if (d.kind === 'rule') {
      parts.push({ t: 'title', text: d.title });
      parts.push({ t: 'text', text: d.rule });
    } else if (d.kind === 'guide') {
      parts.push({ t: 'title', text: d.guide.title });
      if (d.guide.text) parts.push({ t: 'text', text: d.guide.text });
      if ((d.guide.steps || []).length) parts.push({ t: 'list', items: d.guide.steps, ordered: true });
    } else if (d.kind === 'note') {
      parts.push({ t: 'title', text: d.note.question });
      parts.push({ t: 'text', text: d.note.answer });
    }
    if (d.page && d.page !== currentPage()) parts.push({ t: 'buttons', items: [{ label: pageTitle(d.page) + ' kholo', act: { k: 'nav', page: d.page } }] });
    return parts;
  }
  function flowParts(f, lang) {
    const parts = [{ t: 'title', text: f.title }];
    if (f.summary) parts.push({ t: 'text', text: f.summary });
    parts.push({ t: 'list', ordered: true, items: (f.steps || []).map(s => s.name + (s.doer ? ' (' + s.doer + (s.due ? ', ' + s.due : '') + ')' : '')) });
    (f.paths || []).forEach(p => parts.push({ t: 'text', text: p[0] + ': ' + p[1] }));
    const btns = [];
    if (f.start) btns.push({ label: 'Naya kaise shuru karein', act: { k: 'doc', id: 'flow:' + f.key + ':start' } });
    if ((f.rules || []).length) btns.push({ label: 'Niyam (rules)', act: { k: 'rules', key: f.key } });
    if (f.page && f.page !== currentPage()) btns.push({ label: pageTitle(f.page) + ' kholo', act: { k: 'nav', page: f.page } });
    if (btns.length) parts.push({ t: 'buttons', items: btns });
    return parts;
  }
  function chipParts(lang) {
    return [{ t: 'chips', items: (KB().chips || []).map(c => ({ label: (lang === 'en' && c.en) || c.hi, act: { k: 'chip', id: c.id } })) }];
  }
  function stepLine(r) {
    if (r.state === 'done') return 'Poora ho gaya' + (r.billNo ? ' (Bill ' + r.billNo + ')' : '') + '.';
    if (r.state === 'cancelled') return 'Cancel ho gaya' + (r.note ? ': ' + r.note : '') + '.';
    const s = r.step || {};
    let line = 'Step ' + (s.n || (r.done + 1)) + '/' + r.totalSteps + ': ' + (s.label || '');
    if ((s.doers || []).length) line += '. Kiske paas: ' + s.doers.join(', ');
    return line;
  }
  function statusParts(ref, res, lang) {
    if (res.noAccess) return [{ t: 'text', text: T('refNoAccess', lang) }];
    if (!res.found) return [{ t: 'text', text: T('refNotFound', lang, { ref }) }];
    const parts = [];
    res.results.forEach(r => {
      parts.push({ t: 'title', text: r.id + (r.party ? ' · ' + r.party : '') + (r.product ? ' · ' + r.product : '') });
      const items = [stepLine(r)];
      if (r.state === 'hold') items.unshift('Hold par hai' + (r.note ? ': ' + r.note : ''));
      if (r.step && r.step.planned && r.state !== 'done') items.push('Planned: ' + r.step.planned);
      parts.push({ t: 'list', items });
    });
    parts.push(asOfPart(res.asOf));
    const page = res.results[0].page;
    if (page && page !== currentPage()) parts.push({ t: 'buttons', items: [{ label: pageTitle(page) + ' kholo', act: { k: 'nav', page } }] });
    return parts;
  }
  function pendingParts(p, lang) {
    const total = p.delegation.count + p.checklist.count + p.fms.count;
    if (!total) return [{ t: 'text', text: T('nothingPending', lang) }, asOfPart(p.asOf)];
    const parts = [];
    const dueLine = x => x.title + (x.due_date ? ' (' + x.due_date + ')' : '');
    if (p.delegation.count) {
      parts.push({ t: 'title', text: 'Delegation: ' + p.delegation.count + ' pending' });
      parts.push({ t: 'list', items: p.delegation.top.map(dueLine).concat(p.delegation.count > p.delegation.top.length ? ['… aur ' + (p.delegation.count - p.delegation.top.length)] : []) });
    }
    if (p.checklist.count) {
      parts.push({ t: 'title', text: 'Checklist (aaj tak): ' + p.checklist.count + ' pending' });
      parts.push({ t: 'list', items: p.checklist.top.map(dueLine).concat(p.checklist.count > p.checklist.top.length ? ['… aur ' + (p.checklist.count - p.checklist.top.length)] : []) });
    }
    if (p.fms.count) {
      parts.push({ t: 'title', text: 'FMS me aapke step: ' + p.fms.count });
      parts.push({ t: 'list', items: p.fms.top.map(r => r.id + (r.party ? ' · ' + r.party : '') + ' — ' + stepLine(r)) });
    }
    parts.push(asOfPart(p.asOf));
    const btns = [];
    if (p.delegation.count || p.checklist.count) btns.push({ label: 'All Tasks kholo', act: { k: 'nav', page: 'alltasks' } });
    const pages = Array.from(new Set(p.fms.top.map(r => r.page)));
    pages.slice(0, 3).forEach(pg => btns.push({ label: pageTitle(pg) + ' kholo', act: { k: 'nav', page: pg } }));
    if (btns.length) parts.push({ t: 'buttons', items: btns });
    return parts;
  }

  // ── conversation ──
  async function handleQuestion(raw, kind) {
    const q = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!q) return;
    const lang = langOf(q);
    pushMsg({ from: 'me', parts: [{ t: 'text', text: q }] });
    if (q.length > MAX_Q) return reply([{ t: 'text', text: T('tooLong', lang) }]);
    const page = currentPage();

    // A bare number right after "Order status dekho" → number for this page's FMS.
    let ref = findRef(q);
    if (!ref && state.awaiting === 'ref' && /^#?\d{1,6}(-\d{1,3})?$/.test(q)) {
      const pre = page === 'purchase-fms' ? 'PO' : page === 'service-fms' ? 'C' : 'Ord';
      ref = findRef(pre + '-' + q.replace('#', ''));
    }
    if (state.awaiting === 'item' && !ref) state.awaiting = 'item-next'; else state.awaiting = '';

    if (isBlocked(q)) { logQ('blocked', q, 'blocked'); return reply([{ t: 'text', text: T('blocked', lang) }]); }
    if (hasAny(q, KB().refuseWords)) { logQ('blocked', q, 'refused'); return reply([{ t: 'text', text: T('refuse', lang) }]); }
    if (ref) return runLookup(ref, lang, q);
    if (hasAny(q, KB().pendingWords)) return runPending(lang, q);
    if (state.awaiting === 'item-next') { state.awaiting = ''; if (!hasAny(q, KB().howWords)) return runStock(stockIntent(q + ' stock') || q, lang, q); }
    const item = stockIntent(q);
    if (item !== null) {
      if (!item) { state.awaiting = 'item'; logQ('q', q, 'stock-ask', true); return reply([{ t: 'text', text: T('askItem', lang) }]); }
      return runStock(item, lang, q);
    }
    const live = liveIntent(q);
    if (live) return runLive(live.fn, lang, q);
    const countType = countIntent(q);
    if (countType) return runSummary(countType, lang, q);
    if (hasAny(q, KB().countWords)) return clarifyLive(q, lang);
    if (hasAny(q, KB().offTopicWords)) { logQ('blocked', q, 'off-topic'); return reply([{ t: 'text', text: T('offTopic', lang) }]); }

    const words = tokens(q);
    if (hasAny(q, KB().thanksWords) && words.length <= 3) { logQ(kind || 'q', q, 'thanks'); return reply([{ t: 'text', text: T('thanks', lang) }]); }
    if (hasAny(q, KB().greetWords) && words.length <= 3) { logQ(kind || 'q', q, 'hello'); return reply([{ t: 'text', text: T('hello', lang) }].concat(chipParts(lang))); }

    await typing(true);
    try { await ensureKb(); } catch (e) { /* search below just finds nothing */ }
    const rudeSet = new Set((KB().rudeWords || []).map(norm));
    const hits = search(norm(q).split(' ').filter(w => !rudeSet.has(w) && w !== 'app').join(' '), page);
    const wantsAction = hasAny(q, KB().actionWords) && !hasAny(q, KB().howWords);
    const upset = hasAny(q, KB().rudeWords);
    if (upset && !hits.length) { logQ(kind || 'q', q, 'upset', false); return reply([{ t: 'text', text: T('upset', lang) }]); }
    if (!hits.length && periodOf(q) && !wantsAction) return clarifyLive(q, lang); // "aaj ka …" → offer the live figures
    if (!hits.length) {
      logQ(kind || 'q', q, wantsAction ? 'no-change' : '', wantsAction);
      return reply([{ t: 'text', text: T(wantsAction ? 'noChangeBare' : 'unknown', lang) }]);
    }
    // Not sure which one is meant → offer the top 2-3 instead of showing a possibly wrong answer.
    const top = hits[0], second = hits[1];
    const sure = top.cover === 1 && (!second || top.score >= second.score * 1.3 || top.d.page === page || top.d.kind === 'note'); // admin's own note counts as sure
    if (!sure && !wantsAction) {
      logQ(kind || 'q', q, 'clarify:' + hits.map(x => x.d.id).join(','), true);
      return reply((upset ? [{ t: 'text', text: T('sorryShort', lang) }] : []).concat([{ t: 'text', text: T('clarify', lang) },
        { t: 'buttons', items: hits.slice(0, 3).map(x => ({ label: x.d.title, act: { k: 'doc', id: x.d.id } })) }]));
    }
    const parts = [];
    if (upset) parts.push({ t: 'text', text: T('sorryShort', lang) });
    if (wantsAction) parts.push({ t: 'text', text: T('noChange', lang) });
    parts.push(...docParts(hits[0].d, lang));
    if (hits.length > 1) {
      parts.push({ t: 'note', text: T('alsoSee', lang) });
      parts.push({ t: 'buttons', items: hits.slice(1).map(x => ({ label: x.d.title, act: { k: 'doc', id: x.d.id } })) });
    }
    logQ(kind || 'q', q, hits[0].d.id, true);
    reply(parts);
  }
  async function runLookup(ref, lang, q) {
    await typing(true);
    try {
      const res = await api('/api/sahayak/lookup?q=' + encodeURIComponent(ref));
      logQ('lookup', q, 'status:' + ref, true);
      reply(statusParts(ref, res, lang));
    } catch (e) { replyError(e, lang); }
  }
  async function runPending(lang, q) {
    await typing(true);
    try {
      const res = await api('/api/sahayak/my-pending');
      logQ('chip', q, 'pending', true);
      reply(pendingParts(res, lang));
    } catch (e) { replyError(e, lang); }
  }
  // "kitne order chal rahe hain" → 'o2d'; "kitni complaint" → 'sfms'; "kitne PO" → 'purchase'; "sab FMS me kitne" → 'all'.
  function countIntent(q) {
    if (!hasAny(q, KB().countWords)) return '';
    const t = new Set(tokens(q));
    const types = [];
    if (t.has('order')) types.push('o2d');
    if (t.has('complaint')) types.push('sfms');
    if (t.has('purchase') || t.has('indent')) types.push('purchase');
    if (types.length === 1) return types[0];
    if (types.length > 1 || t.has('fms')) return 'all';
    return '';
  }
  const SUM_NAME = { o2d: 'O2D order', sfms: 'Service complaint', purchase: 'Purchase PO' };
  // "aaj / kal / is hafte / is mahine" → count what came in that time instead of everything open
  function periodOf(q) {
    const k = KB().periodWords || {};
    return ['today', 'yesterday', 'week', 'month'].find(p => hasAny(q, k[p])) || '';
  }
  const PERIOD_NAME = { today: 'Aaj', yesterday: 'Kal', week: 'Is hafte', month: 'Is mahine' };
  const dmy = d => String(d || '').split('-').reverse().join('-');
  function summaryParts(res, lang) {
    const parts = [], pages = [];
    (res.results || []).forEach(r => {
      const name = SUM_NAME[r.type] || r.type;
      if (r.noAccess) { parts.push({ t: 'text', text: name + ': ' + T('refNoAccess', lang) }); return; }
      if (r.failed) { parts.push({ t: 'text', text: name + ': ' + T('busy', lang) }); return; }
      if (r.period) {
        const when = PERIOD_NAME[r.period] + ' (' + dmy(r.from) + (r.to !== r.from ? ' se ' + dmy(r.to) : '') + ')';
        parts.push({ t: 'title', text: when + ' aaye ' + name + ': ' + r.created });
        if (r.created) {
          const items = [];
          if (r.running) items.push('Abhi chal rahe: ' + r.running);
          if (r.hold) items.push('Hold par: ' + r.hold);
          if (r.done) items.push('Poore ho gaye: ' + r.done);
          if (r.cancelled) items.push('Cancel: ' + r.cancelled);
          parts.push({ t: 'list', items });
        }
        if (r.page && r.page !== currentPage()) pages.push(r.page);
        return;
      }
      if (!r.open) { parts.push({ t: 'text', text: T('summaryNone', lang, { what: name }) }); return; }
      parts.push({ t: 'title', text: name + ': ' + r.open + ' chal rahe hain' + (r.lines && r.lines !== r.open ? ' (' + r.lines + ' product line)' : '') });
      const items = [];
      if (r.hold) items.push('Hold par: ' + r.hold);
      (r.steps || []).forEach(s => items.push('Step ' + s.n + ' ' + s.label + ': ' + s.count));
      if (items.length) parts.push({ t: 'list', items });
      if (r.page && r.page !== currentPage()) pages.push(r.page);
    });
    parts.push(asOfPart(res.asOf));
    if (pages.length) parts.push({ t: 'buttons', items: pages.map(pg => ({ label: pageTitle(pg) + ' kholo', act: { k: 'nav', page: pg } })) });
    return parts;
  }
  async function runSummary(type, lang, q) {
    await typing(true);
    try {
      const period = periodOf(q);
      const qs = [type === 'all' ? '' : 'type=' + type, period ? 'period=' + period : ''].filter(Boolean).join('&');
      const res = await api('/api/sahayak/summary' + (qs ? '?' + qs : ''));
      logQ('lookup', q, 'summary:' + type + (period ? ':' + period : ''), true);
      reply(summaryParts(res, lang));
    } catch (e) { replyError(e, lang); }
  }
  const inr = n => '\u20B9' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const asOfPart = asOf => ({ t: 'note', text: 'Data: ' + (asOf ? dmy(String(asOf).slice(0, 10)) + String(asOf).slice(10) : '') + ' tak (IST)' });
  // Live figures: aaj_ke_orders / aaj_ki_sale / scot_calls / attendance_aaj (+ leads, cheques).
  // Returns { fn } when the question clearly asks for one, { clarify } when it asks "kitne" about nothing known.
  function liveIntent(q) {
    const k = KB().liveWords || {};
    const counted = hasAny(q, KB().countWords);
    const period = periodOf(q);
    const how = hasAny(q, KB().howWords) && !counted && !period;
    if (how) return null;
    const asked = counted || !!period || hasAny(q, k.ask);
    const has = t => hasAny(q, k[t]);
    if (has('sales')) return { fn: 'sales' };
    if (has('attendance') && (asked || hasAny(q, k.attendanceStrong))) return { fn: 'attendance' };
    if (has('scot') && asked) return { fn: 'scot' };
    if (has('orders') && (period || hasAny(q, k.newWords))) return { fn: 'orders' };
    if (has('leads') && asked) return { fn: 'leads' };
    if (has('cheques') && asked) return { fn: 'cheques' };
    return null;
  }
  async function runLive(fn, lang, q, forcePeriod) {
    await typing(true);
    const period = forcePeriod || periodOf(q) || 'today';
    try {
      const r = await api('/api/sahayak/stats?fn=' + fn + '&period=' + period);
      logQ('lookup', q, 'stats:' + fn + ':' + period, true);
      if (r.noAccess) return reply([{ t: 'text', text: T('statsNoAccess', lang, { page: pageTitle(r.page) }) }, asOfPart(r.asOf)]);
      const when = PERIOD_NAME[r.period] + ' (' + dmy(r.from) + (r.to !== r.from ? ' se ' + dmy(r.to) : '') + ')';
      const parts = [];
      const names = (label, list) => list.length ? label + ': ' + list.slice(0, 15).join(', ') + (list.length > 15 ? ' … (+' + (list.length - 15) + ')' : '') : '';
      if (fn === 'orders') {
        parts.push({ t: 'title', text: when + ' aaye O2D order: ' + r.count + ' — ' + inr(r.value) });
        if (r.count) parts.push({ t: 'list', items: [r.running && 'Abhi chal rahe: ' + r.running, r.hold && 'Hold par: ' + r.hold, r.done && 'Poore ho gaye: ' + r.done, r.cancelled && 'Cancel: ' + r.cancelled].filter(Boolean) });
        parts.push({ t: 'note', text: T('ordersNote', lang) });
      } else if (fn === 'sales') {
        parts.push({ t: 'title', text: when + ' ki sale: ' + r.count + ' bill — ' + inr(r.value) }, { t: 'note', text: T('salesNote', lang) });
      } else if (fn === 'scot') {
        const items = [];
        if (r.planned != null) items.push('Aaj ki list: ' + r.planned + ', unme se ho gaye: ' + r.plannedDone + ', baaki: ' + Math.max(r.planned - r.plannedDone, 0));
        items.push('Kul call ho gaye: ' + r.done);
        r.byWho.slice(0, 8).forEach(x => items.push(x.name + ': ' + x.n));
        items.push('Order mile: ' + r.orders + (r.orders ? ' — ' + inr(r.orderAmount) : ''));
        parts.push({ t: 'title', text: when + ' SCOT calls' }, { t: 'list', items });
      } else if (fn === 'attendance') {
        parts.push({ t: 'title', text: when + ' attendance (' + r.staff + ' staff)' });
        if (r.oneDay) {
          parts.push({ t: 'list', items: ['Present: ' + r.present.length, 'Absent: ' + r.absent.length, 'Leave par: ' + r.onLeave.length, r.off.length ? 'Week off / chhutti: ' + r.off.length : ''].filter(Boolean) });
          [names('Present', r.present), names('Absent', r.absent), names('Leave par', r.onLeave)].filter(Boolean).forEach(t => parts.push({ t: 'text', text: t }));
        } else {
          parts.push({ t: 'list', items: ['Present din (kul): ' + r.presentDays, 'Absent din (kul): ' + r.absentDays, 'Leave din (kul): ' + r.leaveDays] });
        }
      } else if (fn === 'leads') {
        parts.push({ t: 'title', text: when + ' leads' }, { t: 'list', items: ['Incoming: ' + r.incoming, 'Outgoing: ' + r.outgoing] });
      } else if (fn === 'cheques') {
        parts.push({ t: 'title', text: when + ' cheque' }, { t: 'list', items: ['Aaye: ' + r.received + ' — ' + inr(r.amount), 'Clear hue: ' + r.cleared, 'Bounce: ' + r.bounced] });
      }
      parts.push(asOfPart(r.asOf));
      if (r.page && r.page !== currentPage()) parts.push({ t: 'buttons', items: [{ label: pageTitle(r.page) + ' kholo', act: { k: 'nav', page: r.page } }] });
      reply(parts);
    } catch (e) { replyError(e, lang); }
  }
  // "<item name> ke kitne pcs hain" → item name (''), or null when it is not a stock question.
  function stockIntent(q) {
    if (!hasAny(q, KB().stockWords)) return null;
    if (hasAny(q, KB().howWords) && !hasAny(q, KB().countWords)) return null; // "stock kaise dekhe" → the guide
    const drop = new Set((KB().stockWords || []).concat(KB().stockFiller || [], KB().countWords || []).map(norm).filter(w => !w.includes(' ')));
    const phrases = (KB().stockWords || []).map(norm).filter(w => w.includes(' '));
    let t = ' ' + norm(q.replace(/(\d)\s*(?:"|''|inch)/gi, '$1 ')) + ' ';
    phrases.forEach(ph => { t = t.split(' ' + ph + ' ').join(' '); });
    return t.split(' ').filter(w => w && !drop.has(w)).join(' ');
  }
  async function runStock(item, lang, q) {
    await typing(true);
    try {
      const r = await api('/api/sahayak/stock?q=' + encodeURIComponent(item));
      logQ('lookup', q, 'stock:' + item.slice(0, 60), !r.noAccess && (r.matches.length > 0 || r.similar.length > 0));
      if (r.noAccess) return reply([{ t: 'text', text: T('statsNoAccess', lang, { page: pageTitle('stock') }) }, asOfPart(r.asOf)]);
      const line = x => x.name + ' (' + x.code + ') — ' + (x.stock > 0 ? x.stock + ' ' + x.uom : 'stock nahi') + (x.price ? ' — ' + inr(x.price) : '');
      const parts = [];
      if (r.matches.length === 1) {
        const m = r.matches[0];
        parts.push({ t: 'title', text: m.name + ' (' + m.code + ')' });
        parts.push({ t: 'list', items: [m.stock > 0 ? 'Stock: ' + m.stock + ' ' + m.uom : 'Stock nahi hai (' + m.stock + ' ' + m.uom + ')', m.price ? 'Price: ' + inr(m.price) : ''].filter(Boolean) });
      } else if (r.matches.length > 1) {
        parts.push({ t: 'title', text: 'Ye item mile:' }, { t: 'list', items: r.matches.map(line) });
      } else {
        parts.push({ t: 'text', text: T('itemNotFound', lang, { q: item }) });
      }
      const noneInStock = !r.matches.length || r.matches.every(x => x.stock <= 0);
      if (r.similar.length && noneInStock) parts.push({ t: 'note', text: 'Milte-julte item jinka stock hai:' }, { t: 'list', items: r.similar.map(line) });
      if (!r.matches.length && !r.similar.length) parts.push({ t: 'text', text: T('askItem', lang) });
      if (r.priceShown && [...r.matches, ...r.similar].some(x => x.price == null)) parts.push({ t: 'note', text: 'Jahan price nahi likha, wo item Price List me is naam se nahi mila.' });
      parts.push(asOfPart(r.asOf));
      if (currentPage() !== 'stock') parts.push({ t: 'buttons', items: [{ label: pageTitle('stock') + ' kholo', act: { k: 'nav', page: 'stock' } }] });
      reply(parts);
    } catch (e) { replyError(e, lang); }
  }
  // "kitne …" about nothing we know → ask with buttons instead of guessing.
  function clarifyLive(q, lang) {
    const period = periodOf(q) || 'today';
    const w = PERIOD_NAME[period];
    logQ('q', q, 'clarify:live', true);
    return reply([{ t: 'text', text: T('clarify', lang) }, { t: 'buttons', items: [
      { label: w + ' ke order', act: { k: 'live', fn: 'orders', period } }, { label: w + ' ki sale', act: { k: 'live', fn: 'sales', period } },
      { label: w + ' ki attendance', act: { k: 'live', fn: 'attendance', period } }, { label: w + ' ki SCOT calls', act: { k: 'live', fn: 'scot', period } }] }]);
  }
  function replyError(e, lang) {
    reply([{ t: 'text', text: T(e && e.offline ? 'offline' : 'busy', lang) }]);
  }
  async function runChip(id, label) {
    const lang = 'hi';
    const page = currentPage();
    if (id === 'pending') { pushMsg({ from: 'me', parts: [{ t: 'text', text: label }] }); return runPending(lang, label); }
    pushMsg({ from: 'me', parts: [{ t: 'text', text: label }] });
    if (id === 'status') {
      state.awaiting = 'ref';
      const eg = page === 'purchase-fms' ? 'PO-0099' : page === 'service-fms' ? 'C-228' : 'Ord-0552';
      logQ('chip', label, 'status-ask', true);
      return reply([{ t: 'text', text: T('askRef', lang) + ' (' + eg + ')' }]);
    }
    await typing(true);
    await ensureKb().catch(() => null);
    const flows = window.FMS_FLOWS || [];
    if (id === 'howPage') {
      const g = (KB().guides || []).find(x => x.page === page);
      const f = flows.find(x => x.page === page);
      logQ('chip', label + ' [' + page + ']', g ? 'guide:' + page : f ? 'flow:' + f.key : '', !!(g || f));
      if (g) {
        const parts = docParts(kb.docs.find(d => d.kind === 'guide' && d.guide === g), lang);
        const more = kb.docs.filter(d => d.kind === 'guide' && d.page === page && d.guide !== g);
        if (f) more.push(kb.docs.find(d => d.id === 'flow:' + f.key));
        if (more.length) parts.push({ t: 'note', text: T('alsoSee', lang) }, { t: 'buttons', items: more.filter(Boolean).map(d => ({ label: d.title, act: { k: 'doc', id: d.id } })) });
        return reply(parts);
      }
      if (f) return reply(flowParts(f, lang));
      return reply([{ t: 'text', text: pageTitle(page) + ': ' + T('pageNoGuide', lang) }]);
    }
    if (id === 'fms') {
      const here = flows.filter(x => x.page === page);
      logQ('chip', label, here.length ? 'flow:' + here[0].key : 'flow-pick', true);
      if (here.length === 1) return reply(flowParts(here[0], lang));
      const list = here.length ? here : flows;
      return reply([{ t: 'text', text: T('pickFms', lang) }, { t: 'buttons', items: list.map(f => ({ label: f.title, act: { k: 'flow', key: f.key } })) }]);
    }
  }
  async function runAct(act, label) {
    if (busy) return;
    if (act.k === 'chip') return runChip(act.id, label);
    if (act.k === 'nav') {
      if (typeof navigate === 'function') {
        navigate(act.page, document.getElementById('nav-' + act.page));
        if (MOBILE()) close();
      }
      return;
    }
    if (act.k === 'ask') return handleQuestion(act.q, 'chip');
    if (act.k === 'live') { pushMsg({ from: 'me', parts: [{ t: 'text', text: label }] }); return runLive(act.fn, 'hi', label, act.period); }
    await ensureKb().catch(() => null);
    pushMsg({ from: 'me', parts: [{ t: 'text', text: label }] });
    if (act.k === 'doc') {
      const d = kb && kb.docs.find(x => x.id === act.id);
      logQ('chip', label, act.id, !!d);
      return reply(d ? docParts(d, 'hi') : [{ t: 'text', text: T('unknown', 'hi') }]);
    }
    if (act.k === 'flow') {
      const f = (window.FMS_FLOWS || []).find(x => x.key === act.key);
      logQ('chip', label, 'flow:' + act.key, !!f);
      return reply(f ? flowParts(f, 'hi') : [{ t: 'text', text: T('unknown', 'hi') }]);
    }
    if (act.k === 'rules') {
      const f = (window.FMS_FLOWS || []).find(x => x.key === act.key);
      logQ('chip', label, 'rules:' + act.key, !!f);
      return reply(f ? [{ t: 'title', text: f.title + ': niyam' }, { t: 'list', items: f.rules || [] }] : [{ t: 'text', text: T('unknown', 'hi') }]);
    }
  }

  // ── messages + storage ──
  function save() {
    try { localStorage.setItem(storeKey(), JSON.stringify({ chatId: state.chatId, msgs: state.msgs.slice(-MAX_MSGS) })); } catch (e) { /* storage full / private mode */ }
  }
  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem(storeKey()) || 'null');
      if (s && Array.isArray(s.msgs) && s.chatId) { state.chatId = String(s.chatId); state.msgs = s.msgs.slice(-MAX_MSGS); return; }
    } catch (e) { /* bad JSON → fresh chat */ }
    state.chatId = newChatId(); state.msgs = [];
  }
  function pushMsg(m) {
    m.at = now();
    state.msgs.push(m);
    if (state.msgs.length > MAX_MSGS) state.msgs = state.msgs.slice(-MAX_MSGS);
    save();
    if (el.list) { el.list.appendChild(drawMsg(m, true)); scrollDown(); }
  }
  async function reply(parts) {
    await typing(true);
    typing(false);
    pushMsg({ from: 'bot', parts });
    if (!isOpen()) setUnread(true);
  }
  let typingNode = null;
  function typing(on) {
    if (!el.list) return Promise.resolve();
    if (on) {
      busy = true;
      if (!typingNode) {
        typingNode = h('div', { class: 'row bot', 'aria-label': 'Sahayak likh raha hai' }, [h('div', { class: 'bubble typing' }, [h('i'), h('i'), h('i')])]);
        el.list.appendChild(typingNode); scrollDown();
        return new Promise(r => setTimeout(r, 320));
      }
      return Promise.resolve();
    }
    busy = false;
    if (typingNode) { typingNode.remove(); typingNode = null; }
    return Promise.resolve();
  }
  function scrollDown() { requestAnimationFrame(() => { el.list.scrollTop = el.list.scrollHeight; }); }

  function drawParts(parts) {
    const wrap = h('div', { class: 'parts' });
    (parts || []).forEach(p => {
      if (p.t === 'title') wrap.appendChild(h('div', { class: 'p-title', text: p.text }));
      else if (p.t === 'text') wrap.appendChild(h('p', { class: 'p-text', text: p.text }));
      else if (p.t === 'note') wrap.appendChild(h('div', { class: 'p-note', text: p.text }));
      else if (p.t === 'list') {
        const l = h(p.ordered ? 'ol' : 'ul', { class: 'p-list' });
        (p.items || []).forEach(it => l.appendChild(h('li', { text: it })));
        wrap.appendChild(l);
      } else if (p.t === 'buttons' || p.t === 'chips') {
        const row = h('div', { class: p.t === 'chips' ? 'chips' : 'btns' });
        (p.items || []).forEach(b => row.appendChild(h('button', { type: 'button', class: p.t === 'chips' ? 'chip' : 'act', text: b.label, on: { click: () => runAct(b.act, b.label) } })));
        wrap.appendChild(row);
      }
    });
    return wrap;
  }
  function plainText(parts) {
    return (parts || []).map(p => p.t === 'list' ? (p.items || []).map((x, i) => (p.ordered ? (i + 1) + '. ' : '- ') + x).join('\n')
      : (p.t === 'buttons' || p.t === 'chips') ? '' : p.text || '').filter(Boolean).join('\n');
  }
  function drawMsg(m, fresh) {
    const bubble = h('div', { class: 'bubble' }, [drawParts(m.parts)]);
    const meta = h('div', { class: 'meta' }, [h('time', { text: timeLabel(m.at) })]);
    if (m.from === 'bot') {
      const copy = h('button', { type: 'button', class: 'copy', 'aria-label': 'Jawab copy karein', title: 'Copy', text: 'Copy' });
      copy.addEventListener('click', () => {
        const done = () => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1400); };
        if (navigator.clipboard) navigator.clipboard.writeText(plainText(m.parts)).then(done).catch(() => {});
      });
      meta.appendChild(copy);
    }
    return h('div', { class: 'row ' + (m.from === 'me' ? 'me' : 'bot') + (fresh ? ' fresh' : '') }, [h('div', { class: 'col' }, [bubble, meta])]);
  }
  function drawAll() {
    el.list.textContent = '';
    typingNode = null; busy = false;
    state.msgs.forEach(m => el.list.appendChild(drawMsg(m, false)));
    scrollDown();
  }
  function greetIfEmpty() {
    if (state.msgs.length) return;
    const first = String((me && me.name) || '').split(' ')[0];
    pushMsg({ from: 'bot', parts: [{ t: 'text', text: T('greet', 'hi', { name: first }) }].concat(chipParts('hi')) });
  }
  function restart() {
    state = { chatId: newChatId(), msgs: [], awaiting: '' };
    save();
    drawAll();
    greetIfEmpty();
    el.input.focus();
  }

  // ── open / close, focus, keyboard ──
  const isOpen = () => el.panel && !el.panel.hidden;
  function setUnread(on) { el.dot.hidden = !on; }
  function open() {
    if (isOpen()) return;
    lastFocus = document.activeElement;
    el.panel.hidden = false;
    el.fab.setAttribute('aria-expanded', 'true');
    el.panel.setAttribute('aria-modal', MOBILE() ? 'true' : 'false');
    requestAnimationFrame(() => el.panel.classList.add('in'));
    setUnread(false);
    try { localStorage.setItem('sahayak_seen', '1'); } catch (e) { /* ignore */ }
    if (MOBILE()) { document.documentElement.style.overflow = 'hidden'; el.fab.hidden = true; }
    fitViewport();
    drawAll();
    greetIfEmpty();
    ensureKb().catch(() => null);
    setTimeout(() => { if (!MOBILE()) el.input.focus(); else el.back.focus(); }, 60);
  }
  function close() {
    if (!isOpen()) return;
    el.panel.classList.remove('in');
    el.fab.setAttribute('aria-expanded', 'false');
    document.documentElement.style.overflow = '';
    el.fab.hidden = false;
    placeFab();
    setTimeout(() => { el.panel.hidden = true; el.panel.style.height = ''; el.panel.style.top = ''; }, 180);
    if (lastFocus && lastFocus.focus) lastFocus.focus(); else el.fab.focus();
  }
  function focusables() {
    return Array.from(el.panel.querySelectorAll('button:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])')).filter(n => n.offsetParent !== null);
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') {
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], active = shadow.activeElement;
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
  }
  // Mobile: keep the panel (and its input) inside the part of the screen the keyboard leaves.
  function fitViewport() {
    if (!isOpen() || !MOBILE() || !window.visualViewport) { if (el.panel) { el.panel.style.height = ''; el.panel.style.top = ''; } return; }
    el.panel.style.height = window.visualViewport.height + 'px';
    el.panel.style.top = window.visualViewport.offsetTop + 'px';
    scrollDown();
  }
  // Phones: sit above the ERP's own round + button when it is showing.
  function placeFab() {
    const fab = document.getElementById('uiFab');
    const fabShown = fab && MOBILE() && getComputedStyle(fab).display !== 'none';
    el.fab.classList.toggle('lift', !!fabShown);
  }
  function autoGrow() {
    el.input.style.height = 'auto';
    el.input.style.height = Math.min(el.input.scrollHeight, 120) + 'px';
    el.input.style.overflowY = el.input.scrollHeight > 120 ? 'auto' : 'hidden';
  }

  // ── build ──
  const ICON_CHAT = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-4.6 3.5A.9.9 0 0 1 3 20.8V6a2 2 0 0 1 1-2zm4 6.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm4 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm4 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z"/></svg>';
  const ICON_X = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>';
  const ICON_BACK = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M15 5l-7 7 7 7"/></svg>';
  const ICON_NEW = '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/></svg>';
  const ICON_GEAR = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z"/></svg>';
  const ICON_MENU = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M4 7h16M4 12h16M4 17h10"/></svg>';
  function svgBtn(cls, label, svg) {
    const b = h('button', { type: 'button', class: cls, 'aria-label': label, title: label });
    b.innerHTML = svg; // fixed icon markup from this file only
    return b;
  }

  const CSS = `
  :host{all:initial}
  *{box-sizing:border-box}
  .wrap{font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased;line-height:1.45;
    font-size:14px;font-weight:400;font-style:normal;letter-spacing:normal;word-spacing:normal;text-transform:none;text-align:left;text-indent:0;white-space:normal;direction:ltr;visibility:visible}
  button{font:inherit;cursor:pointer}
  .fab{position:fixed;right:24px;bottom:24px;z-index:195;width:56px;height:56px;border-radius:50%;border:none;
    background:var(--color-primary,#010371);color:#fff;display:flex;align-items:center;justify-content:center;
    box-shadow:0 10px 28px -6px rgba(1,3,113,.55);transition:transform .18s ease,box-shadow .18s ease}
  .fab:hover{transform:translateY(-2px);box-shadow:0 14px 32px -6px rgba(1,3,113,.6)}
  .fab:active{transform:scale(.94)}
  .fab:focus-visible,.chip:focus-visible,.act:focus-visible,.icon:focus-visible,.send:focus-visible,.copy:focus-visible{outline:3px solid rgba(216,7,0,.55);outline-offset:2px}
  .fab .dot{position:absolute;top:3px;right:3px;width:13px;height:13px;border-radius:50%;background:var(--color-accent,#D80700);border:2px solid #fff}
  .fab.pulse::after{content:'';position:absolute;inset:0;border-radius:50%;box-shadow:0 0 0 0 rgba(1,3,113,.45);animation:ring 1.6s ease-out 2}
  @keyframes ring{to{box-shadow:0 0 0 16px rgba(1,3,113,0)}}
  .panel{position:fixed;right:24px;bottom:92px;z-index:9000;width:384px;height:min(620px,calc(100vh - 120px));
    background:#fff;border-radius:18px;border:1px solid rgba(1,3,113,.10);box-shadow:0 24px 64px -12px rgba(15,23,42,.35);
    display:flex;flex-direction:column;overflow:hidden;opacity:0;transform:translateY(10px) scale(.97);transform-origin:bottom right;
    transition:opacity .2s ease,transform .2s cubic-bezier(.2,.8,.2,1)}
  .panel.in{opacity:1;transform:none}
  .panel[hidden]{display:none}
  header{display:flex;align-items:center;gap:10px;padding:12px 10px 12px 14px;background:var(--color-primary,#010371);color:#fff;flex:none}
  .avatar{width:38px;height:38px;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;flex:none;overflow:hidden}
  .avatar img{width:30px;height:30px;object-fit:contain}
  .who{flex:1;min-width:0}
  .who b{display:block;font-size:15px;font-weight:700;letter-spacing:.1px}
  .who span{display:flex;align-items:center;gap:6px;font-size:12px;opacity:.85}
  .who span::before{content:'';width:7px;height:7px;border-radius:50%;background:#22c55e}
  .icon{width:44px;height:44px;border-radius:12px;border:none;background:transparent;color:#fff;display:flex;align-items:center;justify-content:center;flex:none}
  .icon:hover{background:rgba(255,255,255,.12)}
  header .icon:focus-visible{outline-color:rgba(255,255,255,.85)}
  .back{display:none}
  .list{flex:1;overflow-y:auto;padding:14px 12px 6px;background:var(--app-bg,#f2f5f9);overscroll-behavior:contain;scroll-behavior:smooth}
  .row{display:flex;margin:0 0 10px}
  .row.me{justify-content:flex-end}
  .row.fresh{animation:pop .22s ease}
  @keyframes pop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
  .col{max-width:88%;display:flex;flex-direction:column}
  .row.me .col{align-items:flex-end}
  .bubble{padding:10px 12px;border-radius:16px;font-size:14px;word-wrap:break-word;overflow-wrap:anywhere}
  .row.bot .bubble{background:#fff;border:1px solid #e2e8f0;border-bottom-left-radius:5px}
  .row.me .bubble{background:var(--color-primary,#010371);color:#fff;border-bottom-right-radius:5px}
  .p-title{font-weight:700;margin:0 0 4px}
  .p-title:not(:first-child){margin-top:10px}
  .p-text{margin:0 0 6px;white-space:pre-wrap}
  .p-text:last-child{margin-bottom:0}
  .p-note{font-size:12.5px;color:#64748b;margin:10px 0 4px}
  .p-list{margin:2px 0 6px;padding-left:20px}
  .p-list li{margin:2px 0}
  .btns,.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .act,.chip{min-height:40px;padding:8px 13px;border-radius:999px;font-size:13px;font-weight:600;text-align:left;line-height:1.25;
    border:1.5px solid rgba(1,3,113,.22);background:#fff;color:var(--color-primary,#010371);transition:background .15s,border-color .15s}
  .act:hover,.chip:hover{background:rgba(1,3,113,.06);border-color:rgba(1,3,113,.4)}
  .chip{background:rgba(1,3,113,.05)}
  .meta{display:flex;align-items:center;gap:8px;margin-top:3px;padding:0 4px;font-size:11px;color:#94a3b8}
  .copy{border:none;background:none;color:#64748b;font-size:11px;padding:4px 6px;min-height:28px;border-radius:6px}
  .copy:hover{background:#e2e8f0}
  .typing{display:flex;gap:4px;align-items:center;padding:13px 14px}
  .typing i{width:7px;height:7px;border-radius:50%;background:#94a3b8;animation:blink 1s infinite}
  .typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}
  @keyframes blink{0%,80%,100%{opacity:.3;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}
  form{display:flex;align-items:flex-end;gap:6px;padding:10px;border-top:1px solid #e2e8f0;background:#fff;flex:none}
  textarea{flex:1;min-height:44px;max-height:120px;resize:none;overflow-y:hidden;border:1.5px solid #e2e8f0;border-radius:14px;padding:11px 12px;
    font:16px/1.35 Inter,system-ui,sans-serif;color:#0f172a;background:#f8fafc;outline:none}
  textarea:focus{border-color:var(--color-primary,#010371);background:#fff;box-shadow:0 0 0 3px rgba(1,3,113,.12)}
  .send{width:44px;height:44px;border-radius:14px;border:none;background:var(--color-primary,#010371);color:#fff;display:flex;align-items:center;justify-content:center;flex:none}
  .send:disabled{opacity:.45;cursor:default}
  .menu{width:44px;height:44px;border-radius:14px;border:1.5px solid #e2e8f0;background:#fff;color:#475569;display:flex;align-items:center;justify-content:center;flex:none}
  .foot{font-size:11px;color:#94a3b8;text-align:center;padding:0 10px 8px;background:#fff;flex:none}
  @media (max-width:768px), (max-height:500px) and (pointer:coarse){
    .fab{right:16px;bottom:calc(76px + env(safe-area-inset-bottom))}
    .fab.lift{bottom:calc(140px + env(safe-area-inset-bottom))}
    .panel{inset:0;width:auto;height:100vh;height:100dvh;border-radius:0;border:none;transform:translateY(16px);transform-origin:bottom center}
    header{padding-top:calc(10px + env(safe-area-inset-top))}
    .back{display:flex}
    .close{display:none}
    .foot{padding-bottom:calc(8px + env(safe-area-inset-bottom))}
    .act,.chip{min-height:44px}
  }
  @media (prefers-reduced-motion:reduce){
    .fab,.panel,.row.fresh,.typing i{transition:none!important;animation:none!important}
    .fab.pulse::after{display:none}
    .list{scroll-behavior:auto}
  }`;

  function build() {
    // inline all:initial beats any page rule on the host, so nothing inherits into the panel
    const host = h('div', { id: 'sahayak-host', style: 'all:initial;display:contents' });
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    el.fab = h('button', { type: 'button', class: 'fab', 'aria-label': 'Ajanta Sahayak kholo', 'aria-expanded': 'false', 'aria-controls': 'sh-panel' });
    el.fab.innerHTML = ICON_CHAT;
    el.dot = h('span', { class: 'dot', hidden: true, 'aria-hidden': 'true' });
    el.fab.appendChild(el.dot);
    el.fab.addEventListener('click', () => (isOpen() ? close() : open()));

    const back = el.back = svgBtn('icon back', 'Wapas', ICON_BACK);
    back.addEventListener('click', close);
    const avatar = h('div', { class: 'avatar' }, [h('img', { src: '/logo-mark-sm.png', alt: '' })]);
    const who = h('div', { class: 'who' }, [h('b', { text: 'Ajanta Sahayak' }), h('span', { text: 'ERP help · online' })]);
    const again = svgBtn('icon', 'Nayi baat shuru karein', ICON_NEW);
    again.addEventListener('click', restart);
    // Admins manage notes / unanswered / chats on the Sahayak page — reached only from here.
    let manage = null;
    if (me.admin) {
      manage = svgBtn('icon', 'Sahayak sambhaliye (Notes, Unanswered, Chats)', ICON_GEAR);
      manage.addEventListener('click', () => { if (typeof navigate === 'function') { navigate('sahayak', null); close(); } });
    }
    el.close = svgBtn('icon close', 'Band karein', ICON_X);
    el.close.addEventListener('click', close);

    el.list = h('div', { class: 'list', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions', 'aria-label': 'Baatcheet' });
    el.input = h('textarea', { rows: '1', maxlength: String(MAX_Q), placeholder: 'Sawaal ya Ord-0552 likhiye', 'aria-label': 'Sawaal likhiye', enterkeyhint: 'send', autocomplete: 'off' });
    el.send = svgBtn('send', 'Bhejein', ICON_SEND);
    el.send.type = 'submit';
    el.send.disabled = true;
    const menu = svgBtn('menu', 'Menu dikhayein', ICON_MENU);
    menu.addEventListener('click', () => { if (!busy) pushMsg({ from: 'bot', parts: chipParts('hi') }); });
    const form = h('form', {}, [menu, el.input, el.send]);
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (busy) return;
      const q = el.input.value;
      if (!q.trim()) return;
      el.input.value = ''; autoGrow(); el.send.disabled = true;
      handleQuestion(q).catch(() => { typing(false); });
    });
    el.input.addEventListener('input', () => { autoGrow(); el.send.disabled = !el.input.value.trim(); });
    el.input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit')); }
    });

    el.panel = h('div', { class: 'panel', id: 'sh-panel', role: 'dialog', 'aria-label': 'Ajanta Sahayak', hidden: true }, [
      h('header', {}, [back, avatar, who, manage, again, el.close]),
      el.list, form,
      h('div', { class: 'foot', text: 'Sahayak sirf jaankari deta hai, kuch badalta nahi.' })
    ]);
    el.panel.addEventListener('keydown', onKey);

    shadow.appendChild(h('div', { class: 'wrap' }, [el.fab, el.panel]));

    let seen = false;
    try { seen = localStorage.getItem('sahayak_seen') === '1'; } catch (e) { /* ignore */ }
    if (!seen) { setUnread(true); el.fab.classList.add('pulse'); }

    placeFab();
    window.addEventListener('resize', () => { placeFab(); fitViewport(); });
    if (window.visualViewport) { window.visualViewport.addEventListener('resize', fitViewport); window.visualViewport.addEventListener('scroll', fitViewport); }
    // Another tab of the same login changed the chat → show the same chat here.
    window.addEventListener('storage', e => {
      if (e.key !== storeKey()) return;
      restore();
      if (isOpen()) drawAll();
    });
  }

  window.Sahayak = {
    boot(user) {
      if (!user || !user.sahayak || shadow) return;
      me = { id: user.id, name: user.name || '', admin: user.role === 'admin' };
      restore();
      build();
    },
    open: () => open(),
    // the admin Sahayak page calls this after a note is saved / deleted
    reloadKb: () => { kb = null; kbLoading = null; },
    // used by tests: run the matcher without the UI
    _debug: { search: (q, p) => ensureKb().then(() => search(q, p).map(s => ({ id: s.d.id, title: s.d.title, score: +s.score.toFixed(2) }))), findRef, langOf, tokens }
  };
})();
