// Web Tools Arsenal - 一番上の「今日の学校の予定」帯。
// 予定データは TimeGrid が公開している schedule.json を直接読む（時間割を直すと、ここにもそのまま出る）。
// 読めないときは、このフォルダの schedule.json（tools/gen-schedule.mjs が TimeGrid から作る控え）を使う。
// DOM に触るのは initToday だけ（他は純粋な関数なので node でテストできる）。
// CSP が style 属性を許さないので、進み具合は段（span）の数で見せる。
import { dotSvg, dotText } from './dotfont.js';

export const TIMEGRID_URL = 'https://kwnfactory2004.github.io/schoolcalendar/';
const TIMEGRID_DATA = '../schoolcalendar/schedule.json'; // 同じサイトの中（CSP の connect-src 'self' で読める）
const WEEK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const WEEK_JA = ['日', '月', '火', '水', '木', '金', '土'];
const CATEGORY = {
  normal: { cls: 'cat-normal', label: '通常授業' },
  exam: { cls: 'cat-exam', label: '試験' },
  oral: { cls: 'cat-oral', label: '口述対策' },
  event: { cls: 'cat-event', label: '行事' },
};
export const BAR_SEGMENTS = 10;
const TRIP_KIND = { meet: '集合・解散', move: '移動', rest: '休憩', visit: '見学・観光', free: '自由時間' };

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const pad2 = (n) => String(n).padStart(2, '0');
export function dateKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// "9:10〜10:00" → [開始分, 終了分]
export function timeRange(time) {
  const m = String(time).match(/^(\d{1,2}):(\d{2})\s*[〜~-]\s*(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
}

// schedule.json として使えるか（壊れていたら false。帯を出さないだけで、ページは動く）
export function isValidSchedule(data) {
  return Boolean(data && typeof data === 'object'
    && Array.isArray(data.periods) && data.periods.every((p) => timeRange(p.time))
    && data.days && typeof data.days === 'object'
    && data.holidays && typeof data.holidays === 'object'
    && data.winter && typeof data.winter.from === 'string' && typeof data.winter.to === 'string');
}

// TimeGrid が公開している schedule.json（まとめ書き [開始コマ, 終了コマ, 題名, 種別]）を、この帯の形に直して base に重ねる。
// 持ち物・研修旅行の行程は TimeGrid 側の schedule.json に無いので、base（このフォルダの schedule.json）のものを使う。
// 形がおかしければ null（base だけで表示する）
export function mergeTimeGrid(base, tg) {
  try {
    const days = {};
    for (const [key, groups] of Object.entries(tg.days)) {
      days[key] = groups.flatMap(([from, to, title, category]) =>
        Array.from({ length: to - from + 1 }, (_, i) => [from + i, title, category]));
    }
    if (Object.keys(days).length === 0) return null;
    const merged = {
      ...base,
      days,
      periods: Object.entries(tg.periods).map(([num, time]) => ({ num: Number(num), time })),
      holidays: tg.holidays,
      winter: Array.isArray(tg.winterBreak) ? { from: tg.winterBreak[0], to: tg.winterBreak[1] } : base.winter,
    };
    return isValidSchedule(merged) ? merged : null;
  } catch (e) {
    return null;
  }
}

// ある日の状態: { kind: 'class'|'holiday'|'winter'|'off'|'weekend', label, items:[[period,title,category]], belongings }
export function dayStatus(data, date) {
  const key = dateKey(date);
  const items = (data.days[key] || []).slice();
  const holiday = data.holidays[key] || '';
  const dow = date.getDay();
  const belongings = (data.belongings && data.belongings[key]) || [];
  const trip = (data.trips && data.trips[key]) || null;
  if (trip && Array.isArray(trip.stops) && trip.stops.length > 0) return { kind: 'trip', label: trip.title, items, belongings, key, trip };
  if (items.length > 0) return { kind: 'class', label: '', items, belongings, key };
  if (holiday) return { kind: 'holiday', label: `祝日（${holiday}）`, items, belongings, key };
  if (key >= data.winter.from && key <= data.winter.to) return { kind: 'winter', label: '冬休み', items, belongings, key };
  if (dow === 0 || dow === 6) return { kind: 'weekend', label: '週末休日', items, belongings, key };
  return { kind: 'off', label: '学校休み', items, belongings, key };
}

// 同じ授業が続くコマを1行にまとめる（例: 1〜3限 卒業試験 2）。now があれば、各行を 済み／今／次／これから に分ける
export function buildRows(data, items, nowMin) {
  const range = new Map(data.periods.map((p) => [Number(p.num), timeRange(p.time)]));
  const rows = [];
  for (const [num, title, category] of items) {
    const r = range.get(Number(num));
    if (!r) continue;
    const last = rows[rows.length - 1];
    if (last && last.title === title && last.category === category && last.to + 1 === Number(num)) {
      last.to = Number(num);
      last.end = r[1];
    } else {
      rows.push({ from: Number(num), to: Number(num), title, category, start: r[0], end: r[1] });
    }
  }
  let nextDone = false;
  for (const row of rows) {
    if (nowMin == null) { row.state = 'later'; continue; }
    if (nowMin >= row.end) row.state = 'past';
    else if (nowMin >= row.start) row.state = 'now';
    else if (!nextDone) { row.state = 'next'; nextDone = true; }
    else row.state = 'later';
  }
  return rows;
}

// 研修旅行などの行程: [{t:"11:00〜12:00"|"10:30", label, kind, note}] → 開始・終了（分）と 済み／今／次 をつける。
// 終わりの時刻が無い行は、次の行の開始まで（最後の行は 24:00 まで）
export function buildTripRows(stops, nowMin) {
  const toMin = (x) => { const m = String(x).match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const rows = [];
  stops.forEach((st, i) => {
    const [a, b] = String(st.t).split('〜');
    const start = toMin(a);
    if (start == null) return;
    const nextStart = stops[i + 1] ? toMin(String(stops[i + 1].t).split('〜')[0]) : 24 * 60;
    const end = b ? toMin(b) : (nextStart ?? start + 30);
    rows.push({ start, end: end ?? start + 30, hasEnd: Boolean(b), label: st.label, kind: st.kind, note: st.note || '' });
  });
  let nextDone = false;
  for (const row of rows) {
    if (nowMin == null) { row.state = 'later'; continue; }
    if (nowMin >= row.end) row.state = 'past';
    else if (nowMin >= row.start) row.state = 'now';
    else if (!nextDone) { row.state = 'next'; nextDone = true; }
    else row.state = 'later';
  }
  return rows;
}

// 画面に出す行を絞る: 今・次・その次。まだ始まっていなければ最初の3つ。全部終わっていれば空
export function pickTripRows(rows) {
  const first = rows.findIndex((r) => r.state === 'now' || r.state === 'next');
  if (first < 0) return [];
  const from = rows[first].state === 'next' && first > 0 && rows[first - 1].state === 'past' ? first : first;
  return rows.slice(from, from + 3);
}

// 画面に出す内容。now は Date
export function buildToday(data, now) {
  const status = dayStatus(data, now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const rows = buildRows(data, status.items, nowMin);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const ts = dayStatus(data, tomorrow);
  const tRows = buildRows(data, ts.items, null);
  const tripRows = status.trip ? buildTripRows(status.trip.stops, nowMin) : null;
  const tomorrowText = ts.kind === 'trip'
    ? ts.label
    : ts.kind === 'class'
    ? tRows.map((r) => `${r.from === r.to ? r.from : r.from + '〜' + r.to}限 ${r.title}`).join(' ／ ')
    : ts.label;
  return {
    date: now,
    status,
    rows,
    tripRows,
    nowMin,
    tomorrow: { key: ts.key, text: tomorrowText, kind: ts.kind, dow: tomorrow.getDay() },
  };
}

// 天気（Open-Meteo・無料・キー不要）。学校＝群馬自動車大学校（伊勢崎）
export const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=36.31&longitude=139.2&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTokyo&forecast_days=2';
export function wxText(c) {
  if (typeof c !== 'number') return '-'; if (c === 85 || c === 86) return '雪';
  if (c === 0) return '快晴'; if (c <= 3) return '晴れ〜くもり'; if (c <= 48) return '霧・くもり';
  if (c <= 57) return '霧雨'; if (c <= 67) return '雨'; if (c <= 77) return '雪'; if (c <= 82) return 'にわか雨'; return '雷雨';
}
// Open-Meteo の返事 → 「今日：晴れ 5〜15℃ 雨10% ／ 明日：…」。形がおかしければ ''
export function formatWeather(j) {
  const d = j && j.daily;
  if (!d || !Array.isArray(d.time) || d.time.length < 2) return '';
  const t = (v) => (typeof v === 'number' ? Math.round(v) : '-');
  return ['今日', '明日'].map((lb, i) => `${lb}：${wxText(d.weather_code?.[i])} ${t(d.temperature_2m_min?.[i])}〜${t(d.temperature_2m_max?.[i])}℃ 雨${d.precipitation_probability_max?.[i] ?? '-'}%`).join(' ／ ');
}

export const fmtTime = (min) => `${Math.floor(min / 60)}:${pad2(min % 60)}`;
const periodLabel = (r) => (r.from === r.to ? String(r.from) : `${r.from}-${r.to}`);

function bar(row, nowMin) {
  const total = row.end - row.start;
  const filled = Math.max(1, Math.min(BAR_SEGMENTS, Math.round(((nowMin - row.start) / total) * BAR_SEGMENTS)));
  return `<span class="today-bar" aria-hidden="true">${Array.from({ length: BAR_SEGMENTS }, (_, i) => `<i class="${i < filled ? 'f' : ''}"></i>`).join('')}</span>`;
}

function renderRow(row, nowMin) {
  const cat = CATEGORY[row.category] || CATEGORY.normal;
  const stateLabel = { now: 'NOW', next: 'NEXT' }[row.state] || '';
  const remain = row.state === 'now' ? `<span class="today-remain">残り ${row.end - nowMin} 分</span>` : '';
  return `<li class="today-row is-${row.state} ${cat.cls}">
    <span class="today-per">${dotSvg(periodLabel(row), { className: 'dot-per', dot: 0.95 })}<span class="today-per-ja">限</span></span>
    <span class="today-main">
      <span class="today-title">${escapeHtml(row.title)}</span>
      <span class="today-sub">${dotSvg(`${fmtTime(row.start)}-${fmtTime(row.end)}`, { className: 'dot-time', dot: 0.95 })}${remain}</span>
      ${row.state === 'now' ? bar(row, nowMin) : ''}
    </span>
    <span class="today-tags">${stateLabel ? `<span class="today-state">${stateLabel}</span>` : ''}<span class="today-pill ${cat.cls}">${escapeHtml(cat.label)}</span></span>
  </li>`;
}

function renderTripRow(row, nowMin) {
  const stateLabel = { now: 'NOW', next: 'NEXT' }[row.state] || '';
  const kindLabel = TRIP_KIND[row.kind] || '移動';
  const range = row.hasEnd ? `${fmtTime(row.start)}-${fmtTime(row.end)}` : fmtTime(row.start);
  const remain = row.state === 'now' && row.hasEnd ? `<span class="today-remain">残り ${row.end - nowMin} 分</span>` : '';
  return `<li class="today-row is-${row.state} cat-event">
    <span class="today-per">${dotSvg(fmtTime(row.start), { className: 'dot-per', dot: 0.95 })}</span>
    <span class="today-main">
      <span class="today-title">${escapeHtml(row.label)}</span>
      <span class="today-sub">${dotSvg(range, { className: 'dot-time', dot: 0.95 })}${remain}${row.note ? `<span class="today-remain">${escapeHtml(row.note)}</span>` : ''}</span>
      ${row.state === 'now' && row.hasEnd ? bar(row, nowMin) : ''}
    </span>
    <span class="today-tags">${stateLabel ? `<span class="today-state">${stateLabel}</span>` : ''}<span class="today-pill cat-event">${escapeHtml(kindLabel)}</span></span>
  </li>`;
}

// ヘッダー右の丸いピルに出す今日の日付（HTML文字列）
export function renderDate(d) {
  return `${dotText(`${d.getMonth() + 1}/${d.getDate()} ${WEEK_EN[d.getDay()]}`, { className: 'dot-date' })}（${WEEK_JA[d.getDay()]}）`;
}

// 帯の中身（HTML文字列）
export function renderToday(vm, weather = '') {
  const head = `<div class="today-head">
    <p class="today-label">${dotText('TODAY', { className: 'dot-today' })}</p>
    <a class="today-link" href="${TIMEGRID_URL}" target="_blank" rel="noopener noreferrer"><span class="cta-link">${dotText('TIMEGRID >', { className: 'dot-cta' })}</span></a>
  </div>`;

  let body;
  if (vm.status.kind === 'trip') {
    const shown = pickTripRows(vm.tripRows || []);
    body = `<p class="today-trip">${escapeHtml(vm.status.label)}</p>` + (shown.length > 0
      ? `<ul class="today-list">${shown.map((r) => renderTripRow(r, vm.nowMin)).join('')}</ul>`
      : '<p class="today-done">今日の行程は終わりました</p>');
  } else if (vm.status.kind === 'class') {
    const done = vm.rows.length > 0 && vm.rows.every((r) => r.state === 'past');
    body = `<ul class="today-list">${vm.rows.map((r) => renderRow(r, vm.nowMin)).join('')}</ul>${done ? '<p class="today-done">今日の授業は終わりました</p>' : ''}`;
    if (vm.status.belongings.length > 0) {
      body += `<p class="today-items">${dotText('ITEMS', { className: 'dot-items' })}<span>${vm.status.belongings.map(escapeHtml).join('・')}</span></p>`;
    }
  } else {
    body = `<p class="today-off is-${vm.status.kind}">${escapeHtml(vm.status.label)}<span>今日は授業がありません</span></p>`;
  }
  if (weather) body += `<p class="today-weather">${dotText('WEATHER', { className: 'dot-weather' })}<span>${escapeHtml(weather)}</span></p>`;
  const tm = vm.tomorrow;
  const foot = `<p class="today-tomorrow">${dotText('TOMORROW', { className: 'dot-tomorrow' })}<span>${escapeHtml(tm.text)}</span></p>`;
  return head + body + foot;
}

// 画面に出す（#today が無い・schedule.json が読めない・壊れているときは、帯を出さずに終わる。ページの他の部分には影響しない）
export async function initToday(doc = document, fetchImpl = fetch, nowFn = () => new Date()) {
  // ヘッダーの日付は、予定が読めなくても出す
  const showDate = () => {
    const pill = doc.getElementById('site-date');
    if (pill) { pill.innerHTML = renderDate(nowFn()); pill.hidden = false; }
  };
  showDate();
  const el = doc.getElementById('today');
  if (!el) return false;
  const loadJson = async (url, ms) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetchImpl(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  };
  let data;
  try {
    // TimeGrid のほうは、遅いときに帯を待たせないよう4秒であきらめる
    const [base, tg] = await Promise.all([
      loadJson('schedule.json', 10000),
      loadJson(TIMEGRID_DATA, 4000).catch(() => null),
    ]);
    if (!isValidSchedule(base)) throw new Error('schedule.json の形がおかしい');
    data = (tg && mergeTimeGrid(base, tg)) || base;
  } catch (e) {
    el.hidden = true;
    return false;
  }
  // 最初の1回だけ登場アニメーション（CSS の .is-intro）。最後に出る「明日」の行が終わったら外す＝1分ごとの作り直しでは動かない。
  // 起動演出中（.is-booting）はCSS側で止まっているので、演出が終わってから始まる
  if (el.classList && el.addEventListener) {
    el.classList.add('is-intro');
    el.addEventListener('animationend', (e) => {
      if (e.target && e.target.classList && e.target.classList.contains('today-tomorrow')) el.classList.remove('is-intro');
    });
    const guard = setTimeout(() => el.classList.remove('is-intro'), 20000);
    if (guard && guard.unref) guard.unref(); // node のテストが終わるのを待たせない
  }
  // 天気は「その日の分」を1回だけ読む。0時を過ぎたら取り直す。失敗したら5分は取り直さない（帯はそのまま）
  let weather = '', wxDay = '', wxBusy = false, wxFailAt = 0;
  const loadWeather = (day) => {
    if (wxBusy || (wxDay !== day && Date.now() - wxFailAt < 300000)) return;
    wxBusy = true;
    Promise.resolve().then(() => fetchImpl(WEATHER_URL)).then((r) => r.json()).then((j) => {
      const text = formatWeather(j);
      if (!text || j.daily.time[0] !== day) throw new Error('weather');
      weather = text; wxDay = day; wxBusy = false; draw();
    }).catch(() => { wxBusy = false; wxFailAt = Date.now(); });
  };
  const draw = () => {
    try {
      showDate();
      const now = nowFn();
      const day = dateKey(now);
      if (wxDay !== day) { weather = ''; loadWeather(day); }
      el.innerHTML = renderToday(buildToday(data, now), weather);
      el.hidden = false;
    } catch (e) {
      el.hidden = true;
    }
  };
  draw();
  // 授業中の「残り○分」と「今／次」を1分ごとに更新。タブに戻ってきたときにも更新
  const tick = setInterval(draw, 60000);
  if (tick && tick.unref) tick.unref(); // node のテストが終わるのを待たせない（ブラウザでは何も起きない）
  if (doc.addEventListener) doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') draw(); });
  return true;
}
