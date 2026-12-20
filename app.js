import { initializeApp } from 'firebase/app';
import { getFirestore, initializeFirestore, persistentLocalCache, collection, doc, addDoc, updateDoc, deleteDoc, setDoc, onSnapshot, query, orderBy, writeBatch } from 'firebase/firestore';
import { FIREBASE, WORKER_URL, VAPID_PUBLIC } from './config.js';
import { startOfDay, addDays, state, missed, doneIn, timesOf, period, anchorOf, endOf, occIn, nextOcc, REMIND } from './zeit.js';

const NAMES = { jason: 'Jason', michelle: 'Michelle' };
// Figuren: Jason 🥸, Michelle 🐶
const AVATAR = { jason: '🥸', michelle: '🐶' };
const CATS = { lebensmittel: ['🥦', 'Lebensmittel'], haushalt: ['🧴', 'Haushalt'], freizeit: ['🎉', 'Freizeit'], sonstiges: ['📦', 'Sonstiges'] };
const DEFAULT_SETTINGS = { budgets: { lebensmittel: 50000, haushalt: 0, freizeit: 0, sonstiges: 0 }, keepDays: 7 };
const EMOJIS = ['🗑️', '🛒', '💸', '🧽', '🧺', '🪴', '🍳', '🍽️', '🎁', '🚗', '🚲', '🐾', '🛏️', '🩺', '📞', '✉️', '🔧', '💪', '🎂', '📌'];
// Symbol automatisch aus dem Titel; spezifische Wörter zuerst
const AUTO_ICON = [
  [/müll|abfall|entsorg|karton|altpapier|altglas|pet\b/i, '🗑️'], [/miete|rechnung|bezahl|überweis|steuer|versicherung|krankenkasse/i, '💸'],
  [/geburtstag/i, '🎂'], [/geschenk/i, '🎁'], [/velo|fahrrad|bike/i, '🚲'], [/auto|tanken|garage|reifen/i, '🚗'],
  [/hund|katze|tier|futter/i, '🐾'], [/pflanz|giess|blume/i, '🪴'], [/bett/i, '🛏️'], [/wäsche|waschen|bügeln/i, '🧺'],
  [/geschirr|abwasch|spülmaschine/i, '🍽️'], [/arzt|zahnarzt|apotheke|medikament/i, '🩺'], [/sport|training|gym|joggen|laufen/i, '💪'],
  [/post|brief|paket/i, '✉️'], [/anruf|telefon/i, '📞'], [/reparier|flicken|werkzeug|montier/i, '🔧'], [/koch|backen|rezept|znacht|zmittag/i, '🍳'],
  [/putz|staubsaug|wisch|bad\b|wc|fenster|aufräum/i, '🧽'], [/einkauf|kaufen|besorgen/i, '🛒'],
];
const iconFor = (x) => x.icon || (AUTO_ICON.find(([re]) => re.test(x.text)) || [, '📌'])[1];

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const chf = new Intl.NumberFormat('de-CH', { style: 'currency', currency: 'CHF' });
const chf0 = new Intl.NumberFormat('de-CH', { style: 'currency', currency: 'CHF', maximumFractionDigits: 0 });
const fmtDay = new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric' });
const fmtDayTime = new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtTime = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' });
const fmtWd = new Intl.DateTimeFormat('de-CH', { weekday: 'short' });
const fmtMonth = new Intl.DateTimeFormat('de-CH', { month: 'long', year: 'numeric' });
const fmtMonthShort = new Intl.DateTimeFormat('de-CH', { month: 'long' });

// ---------- Wer bin ich? Gemeinsamer Link ?k=SCHLÜSSEL, dann einmal Jason oder Michelle wählen (wird auf dem Handy gemerkt) ----------
const url = new URLSearchParams(location.search);
if (url.get('k')) localStorage.setItem('k', url.get('k'));
if (NAMES[url.get('wer')]) localStorage.setItem('wer', url.get('wer')); // alte persönliche Links
if (url.has('wer')) { url.delete('wer'); history.replaceState(null, '', location.pathname + '?' + url); } // ?k= bleibt: Home-Bildschirm braucht es
const ME = localStorage.getItem('wer');
const KEY = localStorage.getItem('k');
$$('[data-me]').forEach((b) => { b.querySelector('.dot').innerHTML = AVATAR[b.dataset.me]; b.onclick = () => { localStorage.setItem('wer', b.dataset.me); location.reload(); }; });
function showPick() {
  $$('[data-me]').forEach((b) => b.classList.toggle('me', b.dataset.me === ME));
  $('#pickCancel').classList.toggle('hidden', !NAMES[ME]);
  $('#pick').classList.remove('hidden');
}
$('#pickCancel').onclick = () => $('#pick').classList.add('hidden');

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (FIREBASE.apiKey.startsWith('HIER')) $('#nokeyMsg').textContent = 'config.js ist noch nicht ausgefüllt (ANLEITUNG, Schritt 2).';
if (!KEY || FIREBASE.apiKey.startsWith('HIER')) { $('#nokey').classList.remove('hidden'); throw new Error('kein Link'); }
if (!NAMES[ME]) { showPick(); throw new Error('noch niemand gewählt'); }

// Daten auch auf dem Handy speichern: startet sofort und geht ohne Empfang (z. B. im Laden). Änderungen werden nachgeschickt.
let db; const fbApp = initializeApp(FIREBASE);
try { db = initializeFirestore(fbApp, { localCache: persistentLocalCache() }); } catch { db = getFirestore(fbApp); }
const col = (c) => collection(db, 'spaces', KEY, c);
const ref = (c, id) => doc(db, 'spaces', KEY, c, id);
const data = { todos: [], einkauf: [], artikel: [], termine: [], ausgaben: [] };
const loaded = new Set();
let settings = DEFAULT_SETTINGS;
let tab = 'todos';
let openList = null;         // id des offenen Einkaufs
let month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);

$('#main').classList.remove('hidden');
$('#meName').textContent = NAMES[ME];
// Oben rechts: beide Figuren, du umrandet. Antippen = Person wechseln
$$('[data-pair]').forEach((el) => {
  const b = document.createElement('button'); b.className = 'pair'; b.setAttribute('aria-label', `Du bist ${NAMES[ME]}. Person wechseln`);
  b.innerHTML = ['jason', 'michelle'].map((p) => `<span class="dot ${p} ${p === ME ? 'me' : ''}" title="${NAMES[p]}">${AVATAR[p]}</span>`).join('');
  b.onclick = showPick; el.replaceWith(b);
});
$('#switchMe').onclick = showPick;
$('#emojiPick').innerHTML = `<input type="radio" name="icon" id="e-auto" value=""><label class="auto" for="e-auto">Auto</label>` +
  EMOJIS.map((e, i) => `<input type="radio" name="icon" id="e${i}" value="${e}"><label for="e${i}">${e}</label>`).join('');
$('#catSeg').innerHTML = Object.entries(CATS).map(([k, [e, n]]) =>
  `<input type="radio" name="cat" id="c-${k}" value="${k}"><label for="c-${k}" title="${n}">${e}</label>`).join('');

const fail = (err) => { $('#nokeyMsg').textContent = 'Keine Verbindung zu den Daten: ' + err.code; $('#nokey').classList.remove('hidden'); };
for (const c of Object.keys(data)) {
  onSnapshot(query(col(c), orderBy(c === 'termine' ? 'when' : 'at')), (s) => {
    data[c] = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    loaded.add(c);
    render();
  }, fail);
}
onSnapshot(ref('settings', 'main'), (s) => {
  const d = s.exists() ? s.data() : {};
  settings = { ...DEFAULT_SETTINGS, ...d, budgets: { ...DEFAULT_SETTINGS.budgets, ...d.budgets } };
  renderSettings(); render();
}, fail);

// ---------- Zeit ----------
const relDay = (t) => {
  const diff = Math.round((startOfDay(t) - startOfDay()) / 864e5);
  return diff === 0 ? 'heute' : diff === 1 ? 'morgen' : diff === -1 ? 'gestern' : fmtDay.format(t);
};
const when = (t) => `${relDay(t)}, ${fmtTime.format(t)}`;
const toLocalIso = (t) => new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString();
const fromDateInput = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

// ---------- Tabs ----------
function go(t) {
  if (t === 'termine') { calDay = startOfDay(); calScroll = true; } // Kalender öffnet immer bei heute (diese Woche, dieser Monat)
  tab = t;
  $$('nav button').forEach((x) => x.classList.toggle('on', x.dataset.go === t));
  $$('[data-tab]').forEach((s) => s.classList.toggle('hidden', s.dataset.tab !== t));
  render();
}
$$('nav button').forEach((b) => b.onclick = () => { if (b.dataset.go === 'einkauf') openList = null; go(b.dataset.go); });

// ---------- Automatisch aufräumen: Erledigtes nach X Tagen löschen ----------
const gone = new Set();
async function cleanup() {
  if (!['todos', 'einkauf', 'artikel'].every((c) => loaded.has(c))) return;
  const cut = Date.now() - settings.keepDays * 864e5;
  const b = writeBatch(db); let n = 0;
  const del = (c, id) => { if (!gone.has(id)) { gone.add(id); b.delete(ref(c, id)); n++; } };
  data.todos.filter((x) => !x.repeat && x.done && x.doneAt < cut).forEach((x) => del('todos', x.id));
  for (const l of data.einkauf) {
    const items = data.artikel.filter((a) => a.list === l.id);
    if (items.length && items.every(handled) && Math.max(...items.map((a) => a.doneAt || a.skippedAt || 0)) < cut) {
      items.forEach((a) => del('artikel', a.id)); del('einkauf', l.id);
    }
  }
  // Vergangene Termine: am Monatsende weg (alles, was vor dem 1. dieses Monats vorbei war)
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  if (loaded.has('termine')) data.termine.filter((x) => !x.repeat && endOf(x) < monthStart).forEach((x) => del('termine', x.id));
  if (n) await b.commit();
}

// ---------- Anzeigen ----------
const name = (p) => `<b class="c-${esc(p)}">${esc(NAMES[p] || '?')}</b>`;
const checkBtn = (c, x, on, extra = '') =>
  `<button class="check ${on ? 'on' : ''} ${extra} c-${esc(x.by)}" data-act="toggle" data-c="${c}" data-id="${x.id}" aria-label="${on ? 'Nicht erledigt' : 'Erledigt'}"><svg viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7"/></svg></button>`;
const body = (c, x, inner) => `<button class="body" data-act="edit" data-c="${c}" data-id="${x.id}">${inner}</button>`;

const repeatLabel = (x) => x.repeat === 'day' ? ((x.every || 1) === 1 ? 'Täglich' : `Alle ${x.every} Tage`) : x.repeat === 'year' ? 'Jährlich'
  : `${timesOf(x) === 1 ? (x.repeat === 'week' ? 'Wöchentlich' : 'Monatlich') : `${timesOf(x)}× pro ${x.repeat === 'week' ? 'Woche' : 'Monat'}`}`;
// «für Jason» + Glocke mit den Erinnerungen
const whoTxt = (x) => (!x.who || x.who === 'both' ? 'für beide' : `für ${name(x.who)}`);
const bellChip = (x) => (x.remind?.length ? `<span class="chip" title="Erinnerung">🔔 ${x.remind.map((c) => REMIND[c]).join(', ')}</span>` : '');
// Frist-Chip: rot, wenn heute der letzte Tag ist
const dueChip = (t, prefix = 'fällig') => {
  const d = Math.round((startOfDay(t) - startOfDay()) / 864e5);
  return d < 0 ? `<span class="chip red">überfällig seit ${relDay(t)}</span>`
    : d === 0 ? `<span class="chip red">heute fällig</span>`
    : `<span class="chip ${d === 1 ? 'due' : ''}">${prefix} ${relDay(t)}</span>`;
};
const lastOf = (x) => (x.history || [])[0];

// Ein To-do in seinem heutigen Zustand: { x, kind: open|done|later|missed, st }
function todoState(x) {
  if (x.repeat) return { x, st: state(x), kind: state(x).kind };
  if (x.done) return { x, kind: 'done' };
  return { x, kind: x.due != null && x.due < startOfDay() ? 'missed' : 'open' };
}

function todoRow({ x, kind, st }, missedP) {
  const chips = [];
  if (x.repeat) chips.push(`<span class="chip">↻ ${repeatLabel(x)}</span>`);
  let check = checkBtn('todos', x, kind === 'done', x.repeat ? 'repeat' : '');
  let meta = `von ${name(x.by)}`;
  if (missedP) { // Eintrag in «Verpasst» für einen Zeitraum
    chips.push(`<span class="chip red">verpasst, fällig war ${relDay(missedP.dl)}</span>`);
    check = `<button class="rowbtn ok" data-act="catchup" data-id="${x.id}" data-p="${missedP.start}">Nachgeholt</button>
             <button class="x" data-act="ack" data-id="${x.id}" data-p="${missedP.start}" aria-label="Ausblenden">✕</button>`;
    meta = '';
  } else if (kind === 'done') {
    const h = x.repeat ? lastOf(x) : { by: x.doneBy, at: x.doneAt };
    if (x.repeat) chips.push(`<span class="chip">wieder ab ${relDay(st.from)}</span>`);
    meta = `erledigt von ${name(h.by)}, ${when(h.at)}`;
  } else if (kind === 'later') {
    chips.push(`<span class="chip">${st.p ? 'wieder' : 'startet'} ab ${relDay(st.from)}</span>`);
    check = '';
    if (lastOf(x)) meta = `zuletzt ${name(lastOf(x).by)}, ${when(lastOf(x).at)}`;
  } else if (x.repeat) { // offen
    if (timesOf(x) > 1) chips.push(`<span class="chip">${st.n} von ${timesOf(x)}</span>`);
    chips.push(dueChip(st.p.dl, 'fällig bis'));
    if (lastOf(x)) meta = `zuletzt ${name(lastOf(x).by)}, ${when(lastOf(x).at)}`;
  } else if (x.due != null) chips.push(dueChip(x.due));
  if (!missedP && kind !== 'done') chips.push(bellChip(x));
  if (x.who && x.who !== 'both') chips.push(`<span>${whoTxt(x)}</span>`);
  if (meta) chips.push(`<span>${meta}</span>`);
  return `<li class="row ${kind === 'done' ? 'is-done' : ''} ${kind === 'later' ? 'is-later' : ''}"><span class="icon" aria-hidden="true">${iconFor(x)}</span>${body('todos', x,
    `<span class="title">${esc(x.text)}</span>${x.note ? `<span class="note">${esc(x.note)}</span>` : ''}<span class="meta">${chips.join('')}</span>`)}${check}</li>`;
}

function render() {
  cleanup();
  renderTodos(); renderShop(); renderCal(); renderMoney();
  $('#fab').classList.toggle('hidden', tab === 'mehr' || (tab === 'einkauf' && openList));
}
setInterval(render, 60e3); // «heute/morgen» und Fälligkeiten nachführen, auch über Mitternacht

function renderTodos() {
  const all = data.todos.map(todoState);
  const by = (k) => all.filter((s) => s.kind === k);
  const dueOf = (s) => (s.x.repeat ? s.st.p.dl : s.x.due ?? Infinity);
  // Jährliche mit Frist in mehr als 4 Wochen: unter «Demnächst» (abhaken geht trotzdem)
  const far = (s) => s.x.repeat === 'year' && s.st.p.dl - startOfDay() > 28 * 864e5;
  const open = by('open').filter((s) => !far(s)).sort((a, b) => dueOf(a) - dueOf(b) || a.x.at - b.x.at);
  const soonOf = (s) => (s.kind === 'open' ? s.st.p.dl : s.st.from);
  const soon = [...by('later'), ...by('open').filter(far)].sort((a, b) => soonOf(a) - soonOf(b));
  const doneAt = (s) => (s.x.repeat ? lastOf(s.x)?.at : s.x.doneAt) || 0;
  const done = by('done').sort((a, b) => doneAt(b) - doneAt(a));
  // Verpasst: einmalige mit Frist in der Vergangenheit + jeder verpasste Zeitraum von wiederkehrenden
  const missedRows = [
    ...by('missed').filter((s) => !s.x.repeat).map((s) => todoRow(s)),
    ...data.todos.filter((x) => x.repeat).flatMap((x) => missed(x).map((p) => todoRow({ x, kind: 'missed' }, p))),
  ];
  const doneToday = data.todos.reduce((n, x) => n + (x.repeat ? (x.history || []).filter((h) => h.at >= startOfDay()).length : x.done && x.doneAt >= startOfDay() ? 1 : 0), 0);
  $('#todoOpen').innerHTML = open.map((s) => todoRow(s)).join('');
  $('#todoMissed').innerHTML = missedRows.join('');
  $('#todoSoon').innerHTML = soon.map((s) => todoRow(s)).join('');
  $('#todoDone').innerHTML = done.map((s) => todoRow(s)).join('');
  $('#todoEmpty').classList.toggle('hidden', open.length > 0);
  $('#hMissed').classList.toggle('hidden', !missedRows.length);
  $('#hSoon').classList.toggle('hidden', !soon.length);
  $('#hDone').classList.toggle('hidden', !done.length);
  $('#todoKeep').textContent = done.length ? `Einmalige verschwinden nach ${settings.keepDays === 1 ? '1 Tag' : settings.keepDays + ' Tagen'}, wiederkehrende kommen von selbst wieder hoch.` : '';
  $('#todoSub').textContent = `${open.length} offen, heute ${doneToday} erledigt`;
  // Zahl am App-Symbol: heute fällig oder überfällig + verpasst
  const urgent = open.filter((s) => dueOf(s) <= startOfDay()).length + missedRows.length;
  if ('setAppBadge' in navigator) (urgent ? navigator.setAppBadge(urgent) : navigator.clearAppBadge()).catch(() => {});
}

function renderShop() {
  const lists = [...data.einkauf].reverse();
  const itemsOf = (id) => data.artikel.filter((a) => a.list === id);
  if (openList && !data.einkauf.some((l) => l.id === openList) && loaded.has('einkauf')) openList = null;
  $('#shopOverview').classList.toggle('hidden', !!openList);
  $('#shopDetail').classList.toggle('hidden', !openList);

  $('#shopLists').innerHTML = lists.map((l) => {
    const it = itemsOf(l.id); const got = it.filter(handled).length;
    const complete = it.length && got === it.length;
    const preview = it.filter((a) => !handled(a)).map((a) => a.text).join(', ');
    return `<li class="row ${complete ? 'is-done' : ''}"><span class="icon" aria-hidden="true">${complete ? '✅' : '🛒'}</span>
      <button class="body" data-act="openlist" data-id="${l.id}"><span class="title">${esc(l.text)}</span>
      ${preview ? `<span class="note" style="-webkit-line-clamp:1">${esc(preview)}</span>` : ''}
      <span class="progress"><i style="width:${it.length ? (got / it.length) * 100 : 0}%"></i></span>
      <span class="meta"><span>${complete ? `fertig ${when(Math.max(...it.map((a) => a.doneAt || a.skippedAt || 0)))}` : `von ${name(l.by)}, ${relDay(l.at)}`}</span></span></button>
      <span class="count">${got}/${it.length}</span></li>`;
  }).join('');
  $('#shopEmpty').classList.toggle('hidden', lists.length > 0);
  const openCount = lists.filter((l) => itemsOf(l.id).some((a) => !handled(a))).length;
  $('#shopSub').textContent = openCount ? `${openCount} ${openCount === 1 ? 'Einkauf' : 'Einkäufe'} offen` : lists.length ? 'Alles eingekauft' : '';

  if (!openList) return;
  const l = data.einkauf.find((x) => x.id === openList);
  if (!l) return;
  const it = itemsOf(l.id).sort((a, b) => handled(a) - handled(b) || a.at - b.at);
  $('#listTitle').textContent = l.text;
  const got = it.filter((a) => a.done).length; const skip = it.filter((a) => a.skipped).length;
  $('#listSub').innerHTML = `${got} von ${it.length} gekauft${skip ? `, ${skip} nicht nötig` : ''}, angelegt von ${name(l.by)}`;
  $('#itemList').innerHTML = it.map((a) => `<li class="row ${a.done ? 'is-done' : ''} ${a.skipped ? 'is-skip' : ''}">
    ${a.skipped ? `<span class="check sm" style="border-style:dotted;color:var(--soft)" aria-hidden="true"></span>` : checkBtn('artikel', a, a.done, 'sm')}
    <span class="body" style="cursor:default"><span class="title">${esc(a.text)}</span>
    <span class="meta"><span>${a.done ? `gekauft von ${name(a.doneBy)}, ${when(a.doneAt)}` : a.skipped ? `nicht nötig, sagt ${name(a.skippedBy)}` : `von ${name(a.by)}`}</span></span></span>
    ${a.done ? '' : `<button class="rowbtn" data-act="skip" data-id="${a.id}">${a.skipped ? 'Doch nötig' : 'Nicht nötig'}</button>`}
    <button class="x" data-act="del" data-c="artikel" data-id="${a.id}" aria-label="${esc(a.text)} löschen">✕</button></li>`).join('');
}
function handled(a) { return !!(a.done || a.skipped); }
function listFinished(listId, exceptId) { return data.artikel.filter((a) => a.list === listId && a.id !== exceptId).every(handled); }

// ---------- Kalender: Liste, Monat, Woche, Tag ----------
let calView = localStorage.getItem('calView') || 'month';
let calDay = startOfDay(); // gewählter Tag
let calScroll = false;     // Tagesansicht: einmal zur aktuellen Stunde bzw. zum ersten Termin scrollen
const UNIT = { day: ['Täglich', 'Tage'], week: ['Wöchentlich', 'Wochen'], month: ['Monatlich', 'Monate'], year: ['Jährlich', 'Jahre'] };
const termRepeat = (x) => ((x.every || 1) === 1 ? UNIT[x.repeat][0] : `Alle ${x.every} ${UNIT[x.repeat][1]}`);
// iPhone hält die App im Hintergrund offen: nach längerer Pause wieder bei heute anfangen
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (Date.now() - hiddenAt > 30 * 6e4) calDay = startOfDay();
  render();
});
const W = (x) => `w-${x.who || 'both'}`;
const fmtLong = new Intl.DateTimeFormat('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtMonthDay = new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'short' });
// Termine (mit Wiederholungen) in [from, to): [{ x, when, end }]
const eventsIn = (from, to) => data.termine.flatMap((x) => occIn(x, from, to).map((o) => ({ x, ...o }))).sort((a, b) => a.when - b.when);
// Fristen offener To-dos in [from, to) – ohne tägliche und mehrmals pro Woche (Routine)
function deadlinesIn(from, to) {
  const out = [];
  for (const x of data.todos) {
    if (!x.repeat) { if (!x.done && x.due != null && x.due >= from && x.due < to) out.push({ x, dl: x.due }); continue; }
    if (x.repeat === 'day' || (x.repeat === 'week' && timesOf(x) > 1)) continue;
    const a = anchorOf(x);
    for (let p = period(x, Math.max(from, a)), i = 0; p.dl < to && i < 60; p = period(x, p.end), i++)
      if (p.dl >= from && p.dl >= a && doneIn(x, p).length < timesOf(x)) out.push({ x, dl: p.dl });
  }
  return out;
}
const timeTxt = (e) => `${fmtTime.format(e.when)}${e.x.end ? `–${fmtTime.format(e.end)}` : ''} Uhr`;
const evRow = (e, past) => `<li class="row ev ${W(e.x)} ${past ? 'is-done' : ''}"><span class="date ${!past && startOfDay(e.when) === startOfDay() ? 'today' : ''}">
    <b>${new Date(e.when).getDate()}</b><span>${fmtWd.format(e.when)}</span></span>${body('termine', e.x,
    `<span class="title">${esc(e.x.text)}</span>${e.x.note ? `<span class="note">${esc(e.x.note)}</span>` : ''}
     <span class="meta">${past ? '<span class="chip" style="color:var(--done)">✓ vorbei</span>' : ''}<span>${relDay(e.when)}, ${timeTxt(e)}</span>${e.x.place ? `<span>📍 ${esc(e.x.place)}</span>` : ''}${e.x.repeat ? `<span class="chip">↻ ${termRepeat(e.x)}</span>` : ''}${past ? '' : bellChip(e.x)}<span>${whoTxt(e.x)}</span></span>`)}</li>`;
const dlRow = (d) => `<li class="row ev ${W(d.x)}"><span class="icon" aria-hidden="true">${iconFor(d.x)}</span>${body('todos', d.x,
    `<span class="title">${esc(d.x.text)}</span><span class="meta">${dueChip(d.dl, 'fällig')}${d.x.repeat ? `<span class="chip">↻ ${repeatLabel(d.x)}</span>` : ''}<span>${whoTxt(d.x)}</span></span>`)}</li>`;
// Liste für einen oder mehrere Tage: Tagestitel + Termine + Fristen
function agenda(from, days, showEmpty) {
  let html = '';
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i); const e = eventsIn(d, addDays(d, 1)).filter((v) => v.when >= d); const f = deadlinesIn(d, addDays(d, 1));
    const past = d < startOfDay();
    if (!e.length && !f.length && (!showEmpty || past)) continue; // leere vergangene Tage weglassen
    html += `<button class="dayhead linkbtn ${d === startOfDay() ? 'today' : ''} ${past ? 'past' : ''}" data-act="gotoday" data-day="${d}" style="display:block">${fmtLong.format(d)}</button>`;
    html += e.length || f.length ? `<ul class="list plain ${past ? 'past' : ''}">${e.map((v) => evRow(v, v.end <= Date.now())).join('')}${f.map(dlRow).join('')}</ul>`
      : '<p class="empty" style="margin-top:0">Nichts geplant.</p>';
  }
  return html || '<p class="empty">Nichts geplant.</p>';
}
function renderCal() {
  const now = Date.now(); const today = startOfDay();
  $(`#calViewSeg [value="${calView}"]`).checked = true;
  ['calNav', 'calMonth', 'calTimeline', 'calAgenda', 'calListView'].forEach((id) => $('#' + id).classList.add('hidden'));
  // Untertitel: nächster Termin
  const next = data.termine.map((x) => ({ x, ...nextOcc(x, now) })).filter((e) => e.end > now).sort((a, b) => a.when - b.when)[0];
  $('#calSub').textContent = next ? `Als Nächstes: ${next.x.text}, ${relDay(next.when)}` : '';

  if (calView === 'list') {
    $('#calListView').classList.remove('hidden');
    const up = data.termine.map((x) => ({ x, ...nextOcc(x, now) })).filter((e) => e.end > now).sort((a, b) => a.when - b.when);
    const past = data.termine.filter((x) => !x.repeat && endOf(x) <= now).map((x) => ({ x, when: x.when, end: endOf(x) })).reverse();
    $('#calList').innerHTML = up.map((e) => evRow(e, false)).join('');
    $('#calDone').innerHTML = past.map((e) => evRow(e, true)).join('');
    $('#hCalDone').classList.toggle('hidden', !past.length);
    $('#calEmpty').classList.toggle('hidden', up.length > 0);
    return;
  }
  $('#calNav').classList.remove('hidden');
  $('#calAgenda').classList.remove('hidden');
  const d0 = new Date(calDay);
  if (calView === 'month') {
    const first = new Date(d0.getFullYear(), d0.getMonth(), 1).getTime();
    const start = addDays(first, -((new Date(first).getDay() + 6) % 7));
    const nextM = new Date(d0.getFullYear(), d0.getMonth() + 1, 1).getTime();
    const weeks = Math.ceil(Math.round((nextM - start) / 864e5) / 7);
    const end = addDays(start, weeks * 7);
    const evs = eventsIn(start, end); const dls = deadlinesIn(start, end);
    $('#calTitle').textContent = fmtMonth.format(d0);
    let cells = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => `<span class="wd">${w}</span>`).join('');
    for (let d = start; d < end; d = addDays(d, 1)) {
      const e = evs.filter((v) => startOfDay(v.when) === d); const f = dls.filter((v) => v.dl === d);
      const dots = [...e.slice(0, 3).map((v) => `<i class="dt ${W(v.x)}"></i>`), ...(f.length ? ['<i class="dt todo"></i>'] : [])].join('');
      const label = `${fmtLong.format(d)}${e.length ? `, ${e.length} Termin${e.length > 1 ? 'e' : ''}` : ''}${f.length ? `, ${f.length} Frist${f.length > 1 ? 'en' : ''}` : ''}`;
      cells += `<button data-act="pickday" data-day="${d}" class="${d < first || d >= nextM ? 'out' : ''} ${d === today ? 'today' : ''} ${d === calDay ? 'sel' : ''}" aria-label="${label}">
        <span class="n">${new Date(d).getDate()}</span><span class="dots">${dots}</span></button>`;
    }
    $('#calMonth').innerHTML = cells;
    $('#calMonth').classList.remove('hidden');
    $('#calAgenda').innerHTML = agenda(calDay, 1, true);
  } else if (calView === 'week') {
    const mon = addDays(calDay, -((d0.getDay() + 6) % 7));
    $('#calTitle').textContent = `${fmtMonthDay.format(mon)} – ${fmtMonthDay.format(addDays(mon, 6))}`;
    $('#calAgenda').innerHTML = agenda(mon, 7, true);
  } else { // Tag: Zeitleiste
    $('#calTitle').textContent = fmtLong.format(calDay);
    const evs = eventsIn(calDay, addDays(calDay, 1));
    const hOf = (t) => Math.max(0, (t - calDay) / 36e5);
    const h0 = Math.min(7, ...evs.map((e) => Math.floor(hOf(e.when)))); const h1 = 24;
    const H = 48;
    // Spalten für Termine, die sich überschneiden
    const cols = []; evs.forEach((e) => { let c = 0; while (cols[c] && cols[c] > e.when) c++; cols[c] = e.end; e.col = c; });
    const nCols = Math.max(1, cols.length);
    let html = '';
    for (let h = h0; h < h1; h++) html += `<div class="hr">${String(h).padStart(2, '0')}:00</div>`;
    html += evs.map((e) => {
      const top = (Math.max(hOf(e.when), h0) - h0) * H; const ht = Math.max(26, (Math.min(hOf(e.end), 24) - Math.max(hOf(e.when), h0)) * H - 2);
      const w = `calc((100% - 62px) / ${nCols})`;
      return `<button class="blk ${W(e.x)}" data-act="edit" data-c="termine" data-id="${e.x.id}" style="top:${top + 1}px;height:${ht}px;left:calc(56px + ${w} * ${e.col});width:calc(${w} - 4px)">
        <b>${esc(e.x.text)}</b><br>${timeTxt(e)}${e.x.place ? `, ${esc(e.x.place)}` : ''}</button>`;
    }).join('');
    if (calDay === today) html += `<div class="now" style="top:${(hOf(now) - h0) * H}px"></div>`;
    $('#calTimeline').innerHTML = html;
    $('#calTimeline').classList.remove('hidden');
    if (calScroll) { // zur aktuellen Zeit (heute) oder zum ersten Termin
      calScroll = false;
      const t = $('#calTimeline .now') || $('#calTimeline .blk');
      if (t) requestAnimationFrame(() => window.scrollTo(0, Math.max(0, t.getBoundingClientRect().top + window.scrollY - 220)));
    }
    const f = deadlinesIn(calDay, addDays(calDay, 1));
    $('#calAgenda').innerHTML = f.length ? `<h2>Fällig an diesem Tag</h2><ul class="list plain">${f.map(dlRow).join('')}</ul>` : '';
    if (!evs.length) $('#calAgenda').innerHTML = '<p class="empty">Keine Termine an diesem Tag.</p>' + $('#calAgenda').innerHTML;
  }
}
$('#calViewSeg').addEventListener('change', (e) => { calView = e.target.value; calScroll = true; localStorage.setItem('calView', calView); renderCal(); });
const calStep = (dir) => {
  const d = new Date(calDay);
  calDay = calView === 'month' ? startOfDay(new Date(d.getFullYear(), d.getMonth() + dir, 1)) : addDays(calDay, dir * (calView === 'week' ? 7 : 1));
  renderCal();
};
$('#calPrev').onclick = () => { calScroll = true; calStep(-1); };
$('#calNext').onclick = () => { calScroll = true; calStep(1); };
$('#calToday').onclick = () => { calDay = startOfDay(); calScroll = true; renderCal(); };

const spentAt = (x) => x.date ?? x.at;
function renderMoney() {
  const from = month.getTime(); const to = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
  const inMonth = data.ausgaben.filter((x) => spentAt(x) >= from && spentAt(x) < to).sort((a, b) => spentAt(b) - spentAt(a));
  const sum = (arr) => arr.reduce((s, x) => s + x.amount, 0);
  const total = sum(inMonth);
  const budgetTotal = Object.values(settings.budgets).reduce((s, v) => s + v, 0);

  $('#mName').textContent = fmtMonth.format(month);
  $('#mNext').disabled = to > Date.now();
  $('#mNext').style.visibility = to > Date.now() ? 'hidden' : '';
  $('#mTotal').textContent = chf.format(total / 100);
  $('#mTotalSub').textContent = budgetTotal
    ? (total <= budgetTotal ? `ausgegeben im ${fmtMonthShort.format(month)}, noch ${chf.format((budgetTotal - total) / 100)} von ${chf0.format(budgetTotal / 100)} Budget übrig`
                            : `ausgegeben im ${fmtMonthShort.format(month)}, ⚠ ${chf.format((total - budgetTotal) / 100)} über dem Budget von ${chf0.format(budgetTotal / 100)}`)
    : `ausgegeben im ${fmtMonthShort.format(month)}. Budget stellst du unter Mehr ein.`;
  $('#mMeter').innerHTML = budgetTotal ? `<i class="${total > budgetTotal ? 'over' : ''}" style="width:${Math.min(100, (total / budgetTotal) * 100)}%"></i>` : '';
  $('#mMeter').classList.toggle('hidden', !budgetTotal);

  $('#catStats').innerHTML = Object.entries(CATS).map(([k, [e, n]]) => {
    const spent = sum(inMonth.filter((x) => (x.cat || 'sonstiges') === k));
    const b = settings.budgets[k];
    const over = b && spent > b;
    return `<div class="catrow"><div class="catline"><b>${e} ${n}</b><span>${chf.format(spent / 100)}${b ? ` von ${chf0.format(b / 100)}` : ''}</span></div>
      ${b ? `<div class="meter"><i class="${over ? 'over' : ''}" style="width:${Math.min(100, (spent / b) * 100)}%"></i></div>` : ''}
      ${over ? `<div class="warn">⚠ ${chf.format((spent - b) / 100)} über Budget</div>` : ''}</div>`;
  }).join('');

  $('#moneyList').innerHTML = inMonth.map((x) => `<li class="row"><span class="icon" aria-hidden="true">${CATS[x.cat || 'sonstiges'][0]}</span>${body('ausgaben', x,
    `<span class="title">${esc(x.text)}</span>${x.note ? `<span class="note">${esc(x.note)}</span>` : ''}
     <span class="meta"><span>${relDay(spentAt(x))}, eingetragen von ${name(x.by)}</span></span>`)}
    <span class="amount">${chf.format(x.amount / 100)}</span></li>`).join('');
  $('#moneyEmpty').classList.toggle('hidden', inMonth.length > 0);
}
$('#mPrev').onclick = () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); renderMoney(); };
$('#mNext').onclick = () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); renderMoney(); };

// ---------- Klicks in Listen ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, c, id } = el.dataset;
  const item = data[c]?.find((x) => x.id === id);
  if (act === 'openlist') { openList = id; window.scrollTo(0, 0); return render(); }
  if (act === 'pickday') { calDay = Number(el.dataset.day); return renderCal(); }
  if (act === 'gotoday') { calDay = Number(el.dataset.day); calView = 'day'; calScroll = true; localStorage.setItem('calView', calView); window.scrollTo(0, 0); return renderCal(); }
  if (act === 'del') return deleteDoc(ref(c, id));
  if (act === 'edit') return openSheet(c, item);
  const now = Date.now();
  const todo = data.todos.find((x) => x.id === id);
  const addHist = (x, h) => [h, ...(x.history || [])].slice(0, 60);
  if (act === 'catchup') return updateDoc(ref('todos', id), { history: addHist(todo, { by: ME, at: now, for: Number(el.dataset.p) }) });
  if (act === 'ack') return updateDoc(ref('todos', id), { acks: [Number(el.dataset.p), ...(todo.acks || [])].slice(0, 30) });
  const art = data.artikel.find((x) => x.id === id);
  if (act === 'skip') {
    await updateDoc(ref('artikel', id), art.skipped ? { skipped: false } : { skipped: true, skippedBy: ME, skippedAt: now });
    return !art.skipped && finishedNotify(art);
  }
  if (act !== 'toggle' || !item) return;

  if (c === 'todos' && item.repeat) {
    const st = state(item);
    if (st.kind === 'done') { // rückgängig: letzte Erledigung in diesem Zeitraum entfernen
      const last = doneIn(item, st.p)[0];
      return updateDoc(ref(c, id), { history: item.history.filter((h) => h !== last) });
    }
    await updateDoc(ref(c, id), { history: addHist(item, { by: ME, at: now }) });
    return notify(`${NAMES[ME]} hat erledigt`, item.text);
  }
  if (item.done) return updateDoc(ref(c, id), { done: false });
  await updateDoc(ref(c, id), { done: true, doneAt: now, doneBy: ME });
  if (c === 'todos') return notify(`${NAMES[ME]} hat erledigt`, item.text);
  finishedNotify(item);
});
// Push nur, wenn damit der ganze Einkauf fertig ist (sonst eine Mitteilung pro Artikel)
function finishedNotify(art) {
  const list = data.einkauf.find((l) => l.id === art.list);
  if (list && listFinished(art.list, art.id)) notify(`${NAMES[ME]} hat eingekauft`, `${list.text} ist erledigt`);
}

// Artikel: «Brot, Zimt, Milch» oder Zeilen → einzelne Artikel
const splitItems = (s) => s.split(/[,\n;]+/).map((x) => x.trim()).filter(Boolean);
async function addItems(listId, text) {
  const b = writeBatch(db); const now = Date.now();
  splitItems(text).forEach((t, i) => b.set(doc(col('artikel')), { list: listId, text: t, by: ME, at: now + i, done: false }));
  await b.commit();
}
$('#itemForm').onsubmit = async (e) => {
  e.preventDefault();
  const text = e.target.text.value;
  e.target.reset();
  if (openList && splitItems(text).length) await addItems(openList, text);
};
$('#shopBack').onclick = () => { openList = null; render(); };
$('#listDelete').onclick = async () => {
  const l = data.einkauf.find((x) => x.id === openList);
  if (!l || !confirm(`«${l.text}» mit allen Artikeln löschen?`)) return;
  const b = writeBatch(db);
  data.artikel.filter((a) => a.list === l.id).forEach((a) => b.delete(ref('artikel', a.id)));
  b.delete(ref('einkauf', l.id));
  openList = null;
  await b.commit();
};
$('#listRename').onclick = async () => {
  const l = data.einkauf.find((x) => x.id === openList);
  const t = l && prompt('Neuer Name', l.text)?.trim();
  if (t) await updateDoc(ref('einkauf', l.id), { text: t });
};

// ---------- Blatt (Neu / Bearbeiten) ----------
const sheet = $('#sheet');
let editing = null; // { c, item }
const TITLES = { todos: ['Neue Aufgabe', 'Aufgabe'], einkauf: ['Neuer Einkauf', 'Einkauf'], termine: ['Neuer Termin', 'Termin'], ausgaben: ['Neue Ausgabe', 'Ausgabe'] };
const TEXT_LABEL = { todos: 'Titel', einkauf: 'Name', termine: 'Was', ausgaben: 'Wofür' };
const TEXT_PH = { todos: 'z. B. Müll rausbringen', einkauf: 'z. B. Dienstagseinkauf', termine: 'z. B. Coiffeur', ausgaben: 'z. B. Coop' };

function openSheet(c, item) {
  editing = { c, item };
  sheet.reset();
  $$('#sheet [data-for]').forEach((el) => {
    const on = el.dataset.for.split(' ').includes(c);
    el.classList.toggle('hidden', !on);
    el.querySelectorAll('input, textarea, select').forEach((i) => (i.disabled = !on));
  });
  $('#sheetTitle').textContent = TITLES[c][item ? 1 : 0];
  $('#fTextLabel').textContent = TEXT_LABEL[c];
  sheet.text.placeholder = TEXT_PH[c];
  sheet.when.required = c === 'termine';
  sheet.amount.required = c === 'ausgaben';
  sheet.text.value = item?.text ?? '';
  sheet.note.value = item?.note ?? '';
  sheet.place.value = item?.place ?? '';
  $('#fNoteLabel').textContent = c === 'ausgaben' ? 'Was habt ihr gekauft? (optional)' : 'Beschreibung (optional)';
  sheet.note.placeholder = c === 'ausgaben' ? 'z. B. Milch, Brot, Poulet, WC-Papier' : '';
  sheet.querySelector(`[name=icon][value="${item?.icon ?? ''}"]`).checked = true;
  sheet.querySelector(`[name=repeat][value="${item?.repeat ?? ''}"]`).checked = true;
  sheet.every.value = item?.every || 1;
  sheet.timesW.value = item?.repeat === 'week' ? timesOf(item) : 1;
  sheet.timesM.value = item?.repeat === 'month' ? timesOf(item) : 1;
  sheet.dlW.value = item?.repeat === 'week' ? item.dl || 7 : 7;
  sheet.dlM.value = item?.repeat === 'month' ? item.dl || 0 : 0;
  const d0 = item?.repeat ? item.start ?? startOfDay(item.at) : item?.due;
  sheet.due.value = d0 != null ? toLocalIso(d0).slice(0, 10) : '';
  // Neuer Termin: am gewählten Kalendertag, heute zur nächsten vollen Stunde, sonst 09:00
  const hNext = new Date().getHours() + 1;
  const newWhen = calDay === startOfDay() && hNext < 24 ? calDay + hNext * 36e5 : calDay + 9 * 36e5;
  sheet.when.value = toLocalIso(item?.when ?? (calView === 'list' ? startOfDay() + Math.min(hNext, 23) * 36e5 : newWhen)).slice(0, 16);
  // Wiederholen beim Termin: Standard-Knopf oder «Eigene» (alle N Tage/Wochen/Monate/Jahre)
  const tr = c === 'termine' ? item?.repeat ?? '' : '';
  const custom = tr && (tr === 'day' || (item.every || 1) > 1);
  sheet.querySelector(`[name=trep][value="${custom ? 'custom' : tr}"]`).checked = true;
  sheet.tEvery.value = custom ? item.every || 1 : 2; sheet.tUnit.value = custom ? tr : 'week';
  $('#tCustom').classList.toggle('hidden', !custom);
  sheet.querySelector(`[name=who][value="${item?.who ?? 'both'}"]`).checked = true;
  const yd = item?.repeat === 'year' ? item.dl || 1231 : (new Date().getMonth() + 1) * 100 + new Date().getDate();
  sheet.dlYd.value = yd % 100; sheet.dlYm.value = Math.floor(yd / 100);
  // Erinnern: Termine auch «2 Std. vorher»; neuer Termin: 1 Tag vorher
  const codes = c === 'termine' ? ['2h', '0d', '1d', '3d', '7d', '14d'] : ['0d', '1d', '3d', '7d', '14d', '30d'];
  const on = item ? item.remind || [] : c === 'termine' ? ['1d'] : [];
  $('#remindPick').innerHTML = codes.map((k) => `<input type="checkbox" name="remind" id="rm-${k}" value="${k}" ${on.includes(k) ? 'checked' : ''}><label for="rm-${k}">${REMIND[k]}${/^[1-9][0-9]*d$/.test(k) ? ' vorher' : ''}</label>`).join('');
  $('#remindHint').textContent = c === 'termine' ? 'Push um 08:00 Uhr (bei «2 Std. vorher» genau dann) an die gewählte Person.'
    : 'Push um 08:00 Uhr vor der Frist, an die gewählte Person. Braucht eine Frist (Fällig am oder Wiederholung).';
  sheet.endTime.value = item?.end ? toLocalIso(item.end).slice(11, 16) : '';
  sheet.amount.value = item?.amount ? (item.amount / 100).toFixed(2) : '';
  sheet.querySelector(`[name=cat][value="${item?.cat ?? 'lebensmittel'}"]`).checked = true;
  sheet.date.value = toLocalIso(item ? spentAt(item) : Date.now()).slice(0, 10);
  dueLabel(item?.repeat);
  // Einkäufe mit gekauften Artikeln zur Auswahl, neueste zuerst
  const bought = [...data.einkauf].reverse().filter((l) => data.artikel.some((a) => a.list === l.id && a.done));
  $('#fFromList').innerHTML = '<option value="">–</option>' + bought.map((l) => `<option value="${l.id}">${esc(l.text)}</option>`).join('');
  $('#fromListBox').classList.toggle('hidden', c !== 'ausgaben' || !bought.length);
  $('#history').innerHTML = (c === 'todos' ? item?.history || [] : []).map((h) => `<li>✓ ${name(h.by)}, ${fmtDayTime.format(h.at)}</li>`).join('');
  $('#sheetDelete').classList.toggle('hidden', !item);
  document.body.classList.add('sheet-open');
  if (!item) setTimeout(() => sheet.text.focus(), 260);
}
const closeSheet = () => { document.body.classList.remove('sheet-open'); editing = null; };
$('#fab').onclick = () => openSheet(tab);
$('#scrim').onclick = closeSheet;
$('#sheetCancel').onclick = closeSheet;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
function dueLabel(rep) {
  $('#fDueLabel').textContent = rep ? 'Startet am (optional)' : 'Fällig am (optional)';
  $$('[data-rep]').forEach((el) => el.classList.toggle('hidden', el.dataset.rep !== rep));
}
$('#dlM').innerHTML = '<option value="0">Monatsende</option>' + Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}.</option>`).join('');
sheet.tEvery.innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
$('#dlYd').innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}.</option>`).join('');
$('#dlYm').innerHTML = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  .map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
sheet.addEventListener('change', (e) => {
  if (e.target.name === 'repeat') dueLabel(e.target.value);
  if (e.target.name === 'trep') $('#tCustom').classList.toggle('hidden', e.target.value !== 'custom');
  if (e.target.name === 'fromList' && e.target.value) { // gekaufte Artikel als Beschreibung einsetzen
    const l = data.einkauf.find((x) => x.id === e.target.value);
    sheet.note.value = data.artikel.filter((a) => a.list === l.id && a.done).sort((a, b) => a.at - b.at).map((a) => a.text).join(', ');
    if (!sheet.text.value.trim()) sheet.text.value = l.text;
  }
});

$('#sheetDelete').onclick = async () => {
  const { c, item } = editing;
  if (!confirm(c === 'termine' && item.repeat ? 'Diesen Termin mit allen Wiederholungen löschen?' : 'Wirklich löschen?')) return;
  closeSheet();
  await deleteDoc(ref(c, item.id));
};

sheet.onsubmit = async (e) => {
  e.preventDefault();
  const { c, item } = editing;
  const f = sheet;
  const text = f.text.value.trim();
  if (!text) return;
  const v = { text };
  if (c !== 'einkauf') v.note = f.note.value.trim();
  if (c === 'termine') {
    v.place = f.place.value.trim();
    const custom = f.trep.value === 'custom';
    v.repeat = custom ? f.tUnit.value : f.trep.value;
    v.every = custom ? Number(f.tEvery.value) : 1;
  }
  if (c === 'todos' || c === 'termine') {
    v.who = f.who.value;
    v.remind = [...f.querySelectorAll('[name=remind]:checked')].map((i) => i.value);
  }
  if (c === 'todos') {
    v.icon = f.icon.value;
    v.repeat = f.repeat.value;
    const d = f.due.value ? fromDateInput(f.due.value) : null;
    if (v.repeat) {
      v.start = d ?? item?.start ?? startOfDay(item?.at);
      v.due = null;
      v.every = v.repeat === 'day' ? Number(f.every.value) : 1;
      v.times = v.repeat === 'week' ? Number(f.timesW.value) : v.repeat === 'month' ? Number(f.timesM.value) : 1;
      v.dl = v.repeat === 'week' ? Number(f.dlW.value) : v.repeat === 'month' ? Number(f.dlM.value)
        : v.repeat === 'year' ? Number(f.dlYm.value) * 100 + Number(f.dlYd.value) : 0;
    } else { v.due = d; v.done = item?.done ?? false; }
  }
  if (c === 'termine') {
    v.when = new Date(f.when.value).getTime(); if (isNaN(v.when)) return;
    v.end = null;
    if (f.endTime.value) { // «Bis» am selben Tag; liegt es vor dem Beginn, gilt der nächste Tag
      const [hh, mm] = f.endTime.value.split(':').map(Number);
      const e = new Date(v.when); e.setHours(hh, mm, 0, 0);
      v.end = e.getTime() <= v.when ? addDays(e.getTime(), 1) : e.getTime();
    }
  }
  if (c === 'ausgaben') {
    v.amount = Math.round(parseFloat(f.amount.value) * 100); // Rappen, keine Rundungsfehler
    if (!(v.amount > 0)) return;
    v.cat = f.cat.value;
    v.date = f.date.value ? fromDateInput(f.date.value) + 12 * 36e5 : Date.now(); // Mittag: keine Zeitzonen-Kante
  }
  closeSheet();
  if (item) return updateDoc(ref(c, item.id), v);
  if (c === 'einkauf') {
    const r = await addDoc(col('einkauf'), { text, by: ME, at: Date.now() });
    if (f.items.value.trim()) await addItems(r.id, f.items.value);
    return;
  }
  await addDoc(col(c), { by: ME, ...v, at: Date.now(), ...(c === 'todos' && !v.repeat ? { done: false } : {}) });
};

// ---------- Einstellungen ----------
$('#budgetInputs').innerHTML = Object.entries(CATS).map(([k, [e, n]]) =>
  `<label class="budget"><span>${e} ${n}</span><input class="field" type="number" inputmode="numeric" min="0" step="10" data-budget="${k}"></label>`).join('');
function renderSettings() {
  $$('[data-budget]').forEach((i) => { if (document.activeElement !== i) i.value = settings.budgets[i.dataset.budget] / 100; });
  const k = $(`#keepSeg [value="${settings.keepDays}"]`); if (k) k.checked = true;
  $(`#weeklySeg [value="${settings.weekly?.[ME] === false ? 'off' : 'on'}"]`).checked = true;
}
$('#weeklySeg').addEventListener('change', (e) => setDoc(ref('settings', 'main'), { weekly: { [ME]: e.target.value === 'on' } }, { merge: true }));
$('#budgetInputs').addEventListener('change', (e) => {
  const k = e.target.dataset.budget; if (!k) return;
  const v = Math.max(0, Math.round(parseFloat(e.target.value || '0') * 100));
  setDoc(ref('settings', 'main'), { budgets: { [k]: v } }, { merge: true });
});
$('#keepSeg').addEventListener('change', (e) => setDoc(ref('settings', 'main'), { keepDays: Number(e.target.value) }, { merge: true }));

function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('theme', t);
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('meta[name=theme-color]').content = dark ? '#15131f' : '#eef0f7';
}
$(`#themeSeg [value="${document.documentElement.dataset.theme}"]`).checked = true;
$('#themeSeg').addEventListener('change', (e) => applyTheme(e.target.value));
applyTheme(document.documentElement.dataset.theme);

// ---------- Push ----------
async function notify(title, body) {
  if (!WORKER_URL) return;
  try { await fetch(WORKER_URL + '/notify', { method: 'POST', body: JSON.stringify({ k: KEY, wer: ME, title, body }) }); }
  catch { /* Push ist Zusatz: Daten sind schon gespeichert */ }
}

// Ist Push auf diesem Handy schon erlaubt, Anmeldung still erneuern: so passt sie auch nach einem Personenwechsel
(async () => {
  if (!WORKER_URL || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) await fetch(WORKER_URL + '/subscribe', { method: 'POST', body: JSON.stringify({ k: KEY, wer: ME, sub }) });
  } catch { /* nächstes Mal */ }
})();

$('#pushBtn').onclick = async () => {
  const msg = (t) => ($('#pushMsg').textContent = t);
  if (!WORKER_URL) return msg('Push ist noch nicht eingerichtet (ANLEITUNG, Schritt 4).');
  if (!('PushManager' in window) || !('Notification' in window))
    return msg('Geht nur aus der App auf dem Home-Bildschirm (iOS 16.4 oder neuer).');
  if (await Notification.requestPermission() !== 'granted') return msg('Nicht erlaubt. Einstellungen → Mitteilungen → Wir zwei.');
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC) });
    const r = await fetch(WORKER_URL + '/subscribe', { method: 'POST', body: JSON.stringify({ k: KEY, wer: ME, sub }) });
    msg(r.ok ? 'Mitteilungen sind eingeschaltet.' : `Der Push-Absender antwortet mit Fehler ${r.status}.`);
  } catch (err) { msg('Fehler: ' + err.message); }
};

function b64u(s) {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}
