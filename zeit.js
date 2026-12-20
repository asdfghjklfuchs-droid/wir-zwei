// Zeit-Logik: wiederkehrende Aufgaben, wiederholte Termine, Erinnerungen. Ohne Browser-Abhängigkeiten:
// läuft in der App, im Push-Absender (worker/bauen.mjs kopiert sie hinein) und in test/zeit.test.mjs.
// Aufgabe: { repeat: 'day'|'week'|'month'|'year', every (Tage, nur day), times (pro Woche/Monat),
//            dl (Frist: Wochentag 1–7 | Monatstag, 0 = Monatsende | Jahr: Monat*100+Tag, z. B. 331 = 31. März),
//            start (Startdatum), at (erstellt), history: [{ by, at, for? }], acks: [Zeitraum-Start, der ausgeblendet wurde],
//            who: 'both'|'jason'|'michelle', remind: ['0d','1d','3d',...] }
// Termin:  { when, end?, repeat: ''|'day'|'week'|'month'|'year', every (alle N Einheiten, Standard 1), who, remind: ['2h','0d','1d',...], place?, note? }

export const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 864e5); // runden: Sommerzeit-Tage haben 23/25 h
export const anchorOf = (x) => x.start ?? startOfDay(x.at);
export const timesOf = (x) => (x.repeat === 'day' ? 1 : x.times || 1);

// Zeitraum, in dem der Tag t liegt: { start, end (exklusiv), dl (Frist-Tag) }
export function period(x, t) {
  t = startOfDay(t);
  if (x.repeat === 'day') {
    const n = x.every || 1; const a = anchorOf(x);
    const start = addDays(a, Math.floor(daysBetween(a, t) / n) * n);
    return { start, end: addDays(start, n), dl: addDays(start, n - 1) };
  }
  if (x.repeat === 'week') {
    const start = addDays(t, -((new Date(t).getDay() + 6) % 7)); // Montag
    return { start, end: addDays(start, 7), dl: addDays(start, (x.dl || 7) - 1) };
  }
  if (x.repeat === 'year') { // vom Tag nach der letzten Frist bis zur nächsten Frist
    const md = x.dl || 1231; const mo = Math.floor(md / 100) - 1; const da = md % 100;
    const dlOf = (y) => new Date(y, mo, Math.min(da, new Date(y, mo + 1, 0).getDate())).getTime();
    let y = new Date(t).getFullYear(); if (t > dlOf(y)) y++;
    return { start: addDays(dlOf(y - 1), 1), end: addDays(dlOf(y), 1), dl: dlOf(y) };
  }
  const d = new Date(t); const y = d.getFullYear(); const m = d.getMonth();
  const last = new Date(y, m + 1, 0).getDate();
  return { start: new Date(y, m, 1).getTime(), end: new Date(y, m + 1, 1).getTime(), dl: new Date(y, m, Math.min(x.dl || last, last)).getTime() };
}

export const doneIn = (x, p) => (x.history || []).filter((h) => { const t = h.for ?? h.at; return t >= p.start && t < p.end; });

// Zustand heute: open (zu tun), done (für diesen Zeitraum erledigt), missed (Frist verpasst), later (startet später / ausgeblendet)
export function state(x, now = Date.now()) {
  const today = startOfDay(now); const a = anchorOf(x);
  if (today < a) return { kind: 'later', from: a };
  const p = period(x, today); const n = doneIn(x, p).length;
  if (n >= timesOf(x)) return { kind: 'done', p, n, from: p.end };
  if (today > p.dl) return { kind: p.dl < a || (x.acks || []).includes(p.start) ? 'later' : 'missed', p, n, from: p.end };
  return { kind: 'open', p, n };
}

// Verpasste Zeiträume (neueste zuerst, höchstens 6 zurück), die noch nicht nachgeholt oder ausgeblendet sind
export function missed(x, now = Date.now()) {
  const out = []; const today = startOfDay(now); const a = anchorOf(x);
  let p = period(x, today);
  for (let i = 0; i < 6 && p.end > a; i++) {
    if (today > p.dl && p.dl >= a && doneIn(x, p).length < timesOf(x) && !(x.acks || []).includes(p.start)) out.push(p);
    p = period(x, p.start - 1);
  }
  return out;
}

// ---------- Termine ----------
export const endOf = (x) => x.end ?? x.when + 2 * 36e5; // ohne «Bis»: 2 Stunden
// k-tes Vorkommen eines wiederholten Termins: alle «every» Tage/Wochen/Monate/Jahre (31. → letzter Tag in kürzeren Monaten)
function occK(x, k) {
  const n = k * (x.every || 1);
  if (x.repeat === 'day' || x.repeat === 'week') return addDays(x.when, n * (x.repeat === 'week' ? 7 : 1)); // gleiche Uhrzeit, auch über Sommerzeit
  const o = new Date(x.when); const d = new Date(o);
  d.setDate(1); d.setMonth(o.getMonth() + n * (x.repeat === 'year' ? 12 : 1));
  d.setDate(Math.min(o.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}
// Alle Vorkommen, die sich mit [from, to) überschneiden: [{ when, end }]
export function occIn(x, from, to) {
  const dur = endOf(x) - x.when;
  if (!x.repeat) return x.when < to && x.when + dur > from ? [{ when: x.when, end: x.when + dur }] : [];
  // grob vorspringen, damit tägliche Termine nach Jahren nicht tausendmal durchgezählt werden
  const stepDays = (x.every || 1) * { day: 1, week: 7, month: 28, year: 365 }[x.repeat];
  let k = Math.max(0, Math.floor((from - dur - x.when) / (stepDays * 864e5)) - 2);
  while (k > 0 && occK(x, k) + dur > from) k--; // sicher vor dem ersten Treffer beginnen
  const out = [];
  for (let i = 0, w = occK(x, k); w < to && i < 500; w = occK(x, ++k), i++) if (w + dur > from) out.push({ when: w, end: w + dur });
  return out;
}
// Nächstes Vorkommen, das noch nicht vorbei ist (einmalige: das eine, auch wenn vorbei)
export function nextOcc(x, now = Date.now()) {
  if (!x.repeat) return { when: x.when, end: endOf(x) };
  return occIn(x, now, now + 400 * 864e5)[0] ?? { when: x.when, end: endOf(x) };
}

// ---------- Erinnerungen (Push um 08:00, bzw. 2 Std. vor einem Termin) ----------
export const REMIND = { '2h': '2 Std. vorher', '0d': 'Am Tag', '1d': '1 Tag', '2d': '2 Tage', '3d': '3 Tage', '7d': '1 Woche', '14d': '2 Wochen', '30d': '1 Monat' };
const at8 = (t) => { const d = new Date(t); d.setHours(8, 0, 0, 0); return d.getTime(); };
export const forWho = (x, p) => !x.who || x.who === 'both' || x.who === p;
export const whoList = (x) => (!x.who || x.who === 'both' ? ['jason', 'michelle'] : [x.who]);
// Frist eines To-dos, an die erinnert wird (null = keine / schon erledigt)
export function todoDeadline(x, now = Date.now()) {
  if (x.repeat) { const st = state(x, now); return st.kind === 'open' ? st.p.dl : null; }
  return x.done || x.due == null ? null : x.due;
}
// Erinnerungen, deren Zeit in (now - grace, now] liegt. key ist eindeutig pro Vorkommen und Erinnerung.
export function dueReminders({ todos = [], termine = [] }, now = Date.now(), grace = 6 * 36e5) {
  const out = [];
  const fireOf = (code, t) => (code === '2h' ? t - 2 * 36e5 : at8(addDays(startOfDay(t), -parseInt(code, 10))));
  for (const x of termine) {
    if (!x.remind?.length) continue;
    const o = nextOcc(x, now);
    for (const code of x.remind) {
      const fire = fireOf(code, o.when);
      if (fire <= now && now - fire < grace && now < o.when) out.push({ key: `${x.id}:${o.when}:${code}`, kind: 'termin', x, t: o.when });
    }
  }
  for (const x of todos) {
    if (!x.remind?.length) continue;
    const dl = todoDeadline(x, now); if (dl == null) continue;
    for (const code of x.remind) {
      if (code === '2h') continue;
      const fire = fireOf(code, dl);
      if (fire <= now && now - fire < grace && now < addDays(dl, 1)) out.push({ key: `${x.id}:${dl}:${code}`, kind: 'todo', x, t: dl });
    }
  }
  return out;
}
const fDay = new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric' });
const fTime = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' });
const fWd = new Intl.DateTimeFormat('de-CH', { weekday: 'short' });
const inDays = (t, now) => { const n = Math.round((startOfDay(t) - startOfDay(now)) / 864e5); return n <= 0 ? 'Heute' : n === 1 ? 'Morgen' : `In ${n} Tagen`; };
export function reminderText(r, now = Date.now()) {
  const { x, t } = r;
  if (r.kind === 'termin') return { title: `🔔 ${x.text}`, body: `${inDays(t, now)}, ${fDay.format(t)}, ${fTime.format(t)} Uhr${x.place ? `, ${x.place}` : ''}` };
  const left = x.repeat && (x.times || 1) > 1 ? ` Noch ${(x.times || 1) - doneIn(x, period(x, now)).length} von ${x.times}.` : '';
  return { title: `🔔 ${x.text}`, body: `${inDays(t, now) === 'Heute' ? 'Heute fällig' : `${inDays(t, now)} fällig (${fDay.format(t)})`}.${left}` };
}
// Wochenvorschau für eine Person (Montag 08:00): Termine und Fristen der Woche. null = nichts los.
export function weekDigest({ todos = [], termine = [] }, now, p) {
  const mon = addDays(startOfDay(now), -((new Date(now).getDay() + 6) % 7)); const sun = addDays(mon, 7);
  const items = [];
  for (const x of termine) if (forWho(x, p)) for (const o of occIn(x, mon, sun)) if (o.when >= mon) items.push([o.when, `${fWd.format(o.when)} ${fTime.format(o.when)} ${x.text}`]);
  for (const x of todos) {
    if (!forWho(x, p) || x.repeat === 'day' || x.repeat === 'week') continue; // Routine nicht aufzählen
    const dl = todoDeadline(x, now);
    if (dl != null && dl >= mon && dl < sun) items.push([dl + 864e5 - 1, `${fWd.format(dl)} bis: ${x.text}`]);
  }
  if (!items.length) return null;
  items.sort((a, b) => a[0] - b[0]);
  return { title: `📅 Diese Woche (${items.length})`, body: items.map((i) => i[1]).join('\n') };
}
