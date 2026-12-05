// 레인로그 계정 동기화: Supabase 데이터베이스의 entries 표 하나에 기록을 항목 단위로 저장한다.
//
// 서버 용량과 전송량을 아끼는 방법
// - 기록 하나 = 한 줄. 빈 값·기본값·계산되는 값(총 거리, 자동 반복 횟수)은 빼고 짧은 이름으로 압축한다.
// - 동기화할 때는 지난번 이후 바뀐 줄만 받고(pull), 이 기기에서 바뀐 줄만 보낸다(push).
// - 삭제한 기록은 내용 없이 '삭제됨' 표시(data = null)만 남긴다.
// DOM에 의존하지 않으므로 Node 테스트에서도 그대로 불러온다.
import * as S from './store.js';

export const META_KEY = 'lanelog:cloud';
export const OWNER_KEY = 'lanelog:owner';
const PAGE = 1000;
const PUSH_BATCH = 200;
const FULL_PULL_MS = 7 * 86400000; // 일주일에 한 번은 처음부터 다시 받아 혹시 놓친 줄이 없게 한다

export class CloudError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'CloudError';
    this.code = code;
    this.status = status;
  }
}

// ---------- 압축 형식 ----------
// 선택지(상태·다리 가라앉음·평가)는 store.js 목록의 순서 번호로 저장하므로, 목록은 뒤에 덧붙이기만 해야 한다.

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const trimEnd = arr => { while (arr.length && !arr[arr.length - 1]) arr.pop(); return arr; };
const idx = (list, v) => Math.max(0, list.indexOf(v));
const at = (list, i, fallback) => (Number.isInteger(i) && list[i] !== undefined ? list[i] : fallback);
const TEXT_FIELDS = [['breath', 'b'], ['kick', 'k'], ['difficulty', 'df'], ['memo', 'mm'], ['symptoms', 'sy'], ['reflection', 'rf']];
const DEFAULT_ROUTINE = (() => { const r = S.defaultSettings().routine; return [...S.STROKE_KEYS.map(k => r[k]), r.minutes]; })();
const FOCUS_DEFAULT = S.STATUSES.indexOf('연습 예정');

export function packSession(s) {
  const o = { d: s.date };
  const st = idx(S.STATUSES, s.status);
  if (st) o.st = st;
  const strokes = trimEnd(S.STROKE_KEYS.map(k => s.strokes[k]));
  if (strokes.length) o.s = strokes;
  if (s.minutes) o.m = s.minutes;
  if (s.reps !== Math.round(s.total / S.POOL_LENGTH)) o.r = s.reps;
  if (s.rpe !== 5) o.p = s.rpe;
  const sk = idx(S.SINK_VALUES, s.sink);
  if (sk) o.sk = sk;
  const tags = S.CORE_TITLES.reduce((m, title, i) => (s.tags.includes(title) ? m | (1 << i) : m), 0);
  if (tags) o.t = tags;
  for (const [field, k] of TEXT_FIELDS) if (s[field]) o[k] = s[field];
  if (s.createdAt) o.c = s.createdAt;
  return o;
}

export function unpackSession(id, o, updatedAt) {
  if (!isObj(o)) return null;
  const strokes = Object.fromEntries(S.STROKE_KEYS.map((k, i) => [k, Array.isArray(o.s) ? Number(o.s[i]) || 0 : 0]));
  const total = S.STROKE_KEYS.reduce((a, k) => a + Math.max(0, Math.round(strokes[k])), 0);
  const s = {
    id, date: o.d, status: at(S.STATUSES, o.st ?? 0, '완료'), strokes,
    reps: o.r ?? Math.round(total / S.POOL_LENGTH), minutes: o.m || 0, rpe: o.p ?? 5,
    sink: at(S.SINK_VALUES, o.sk ?? 0, '미확인'),
    tags: S.CORE_TITLES.filter((_, i) => (Number(o.t) || 0) & (1 << i)),
    createdAt: o.c || 0, updatedAt,
  };
  for (const [field, k] of TEXT_FIELDS) s[field] = typeof o[k] === 'string' ? o[k] : '';
  return S.normalizeSession(s);
}

export function packReview(r) {
  const o = {};
  if (r.changes) o.ch = r.changes;
  if (r.summary) o.su = r.summary;
  const focus = trimEnd(r.focus.map(f => {
    const e = {};
    if (f.title) e.t = f.title;
    if (f.memo) e.m = f.memo;
    const st = S.STATUSES.indexOf(f.status);
    if (st !== FOCUS_DEFAULT && st >= 0) e.s = st;
    return Object.keys(e).length ? e : 0;
  }));
  if (focus.length) o.f = focus;
  const a = {};
  for (const c of S.CORES) {
    const x = r.assessments[c.key];
    const v = idx(S.ASSESSMENT_VALUES, x.value);
    if (v || x.note) a[c.key] = x.note ? [v, x.note] : [v];
  }
  if (Object.keys(a).length) o.a = a;
  if (r.done) o.dn = 1;
  return o;
}

export function unpackReview(o, updatedAt) {
  if (!isObj(o)) return S.normalizeReview(null);
  const focus = [0, 1].map(i => {
    const f = Array.isArray(o.f) && isObj(o.f[i]) ? o.f[i] : {};
    return { title: f.t || '', memo: f.m || '', status: at(S.STATUSES, f.s ?? FOCUS_DEFAULT, '연습 예정') };
  });
  const assessments = Object.fromEntries(S.CORES.map(c => {
    const x = Array.isArray(o.a?.[c.key]) ? o.a[c.key] : [0];
    return [c.key, { value: at(S.ASSESSMENT_VALUES, x[0], 'unverified'), note: typeof x[1] === 'string' ? x[1] : '' }];
  }));
  return S.normalizeReview({ changes: o.ch || '', summary: o.su || '', focus, assessments, done: o.dn === 1, updatedAt });
}

export function packSettings(st) {
  const o = {};
  if (st.name) o.n = st.name;
  const rt = [...S.STROKE_KEYS.map(k => st.routine[k]), st.routine.minutes];
  if (rt.some((v, i) => v !== DEFAULT_ROUTINE[i])) o.rt = rt;
  const bl = trimEnd([st.baseline.free, st.baseline.back, st.baseline.breast]);
  if (bl.length) o.bl = bl;
  if (st.lap !== 50) o.lp = st.lap;
  return o;
}

export function unpackSettings(o, updatedAt) {
  if (!isObj(o)) return S.normalizeSettings(null);
  const rt = Array.isArray(o.rt) ? o.rt : DEFAULT_ROUTINE;
  const bl = Array.isArray(o.bl) ? o.bl : [];
  return S.normalizeSettings({
    name: o.n || '',
    routine: { ...Object.fromEntries(S.STROKE_KEYS.map((k, i) => [k, rt[i] || 0])), minutes: rt[S.STROKE_KEYS.length] || 0 },
    baseline: { free: bl[0] || '', back: bl[1] || '', breast: bl[2] || '' },
    lap: o.lp ?? 50,
    updatedAt,
  });
}

export const packConsent = c => ({ v: c.v, a: c.agreedAt, ...(c.health ? { h: 1 } : {}) });
export const unpackConsent = (o, updatedAt) => S.normalizeConsent(isObj(o) ? { v: o.v, agreedAt: o.a, health: o.h === 1, updatedAt } : null);

// ---------- 기록 전체 ↔ 서버의 줄(entry) ----------

/** key → { key, data(압축 JSON 문자열, 삭제면 null), updated_at } */
export function stateToEntries(st) {
  const out = new Map();
  const put = (key, data, t) => out.set(key, { key, data, updated_at: Math.max(1, t) });
  for (const [id, t] of Object.entries(st.deleted)) put(`s:${id}`, null, t);
  for (const s of st.sessions) put(`s:${s.id}`, JSON.stringify(packSession(s)), s.updatedAt);
  for (const [week, r] of Object.entries(st.reviews)) if (r.updatedAt) put(`r:${week}`, JSON.stringify(packReview(r)), r.updatedAt);
  if (st.settings.updatedAt) put('settings', JSON.stringify(packSettings(st.settings)), st.settings.updatedAt);
  if (st.consent.updatedAt) put('consent', JSON.stringify(packConsent(st.consent)), st.consent.updatedAt);
  return out;
}

/** 서버에서 받은 줄들을 기록 형태로 (같은 키가 여러 번 오면 나중 것이 이긴다) */
export function entriesToState(rows) {
  const latest = new Map();
  for (const row of rows) latest.set(row.key, row);
  const st = { sessions: [], reviews: {}, deleted: {} };
  for (const row of latest.values()) {
    const t = Number(row.updated_at) || 0;
    let o = null;
    if (row.data != null) {
      try { o = JSON.parse(row.data); } catch { continue; } // 읽을 수 없는 줄은 건너뛴다
    }
    if (row.key.startsWith('s:')) {
      const id = row.key.slice(2);
      if (o === null) st.deleted[id] = t;
      else { const s = unpackSession(id, o, t); if (s) st.sessions.push(s); }
    } else if (row.key.startsWith('r:') && o) st.reviews[row.key.slice(2)] = unpackReview(o, t);
    else if (row.key === 'settings' && o) st.settings = unpackSettings(o, t);
    else if (row.key === 'consent' && o) st.consent = unpackConsent(o, t);
  }
  return S.normalizeState(st);
}

// ---------- 동기화 상태 (기기에 저장) ----------

export const freshMeta = userId => ({ userId, cursor: null, known: {}, lastSyncedAt: 0, fullAt: 0 });

export function loadMeta(storage, userId) {
  try {
    const m = JSON.parse(storage.getItem(META_KEY) || 'null');
    if (isObj(m) && m.userId === userId && isObj(m.known)) return m;
  } catch { /* 손상되면 처음부터 */ }
  return freshMeta(userId);
}
export const saveMeta = (meta, storage) => storage.setItem(META_KEY, JSON.stringify(meta));

/** 이 기기에서 바뀌었지만 아직 서버에 올리지 않은 줄 */
export const pendingEntries = (st, meta) => [...stateToEntries(st).values()].filter(e => e.updated_at > (meta.known[e.key] || 0));

// ---------- Supabase REST ----------

function headers(key, token, extra = {}) {
  return { apikey: key, Authorization: `Bearer ${token}`, ...extra };
}

async function call(fetchImpl, url, opts) {
  let res;
  try {
    res = await fetchImpl(url, { cache: 'no-store', ...opts });
  } catch {
    throw new CloudError('인터넷에 연결되어 있지 않아요. 연결되면 자동으로 올릴게요.', 'offline');
  }
  if (res.ok) return res;
  let detail = '';
  try { const b = await res.json(); detail = b.message || b.msg || b.error_description || ''; } catch { /* 본문 없음 */ }
  if (res.status === 401) throw new CloudError('로그인이 만료됐어요.', 'auth', 401);
  if (res.status === 403) throw new CloudError('이 기록에 접근할 권한이 없어요. 다시 로그인해 주세요.', 'permission', 403);
  if (/storage limit/.test(detail)) throw new CloudError('계정 저장 공간(1인당 5MB)이 가득 차서 더 올리지 못했어요. 기록은 이 기기에 그대로 있어요.', 'limit', res.status);
  if (res.status === 429) throw new CloudError('요청이 많아 잠시 쉬었다가 다시 올릴게요.', 'ratelimit', 429);
  throw new CloudError(`서버에 잠시 문제가 있어요. 잠시 뒤 다시 시도할게요. (${res.status}${detail ? ` ${detail}` : ''})`, 'http', res.status);
}

const quote = v => `"${String(v).replace(/["\\]/g, '\\$&')}"`;

/** cursor(마지막으로 받은 줄의 서버 시각·키) 이후의 줄만 받는다. 1000줄씩 나눠서. */
async function pullAll({ url, key, token, userId, fetchImpl }, cursor) {
  const rows = [];
  let after = cursor?.at ? { server_at: cursor.at, key: cursor.key || '' } : null;
  for (let page = 0; page < 1000; page++) {
    const q = new URLSearchParams({ select: 'key,data,updated_at,server_at', user_id: `eq.${userId}`, order: 'server_at.asc,key.asc', limit: String(PAGE) });
    if (after) q.set('or', `(server_at.gt.${quote(after.server_at)},and(server_at.eq.${quote(after.server_at)},key.gt.${quote(after.key)}))`);
    const res = await call(fetchImpl, `${url}/rest/v1/entries?${q}`, { headers: headers(key, token) });
    const batch = await res.json();
    if (!Array.isArray(batch)) throw new CloudError('서버 응답을 읽지 못했어요.', 'http');
    rows.push(...batch);
    if (batch.length < PAGE) break;
    after = batch[batch.length - 1];
  }
  return rows;
}

async function push({ url, key, token, userId, fetchImpl }, entries) {
  for (let i = 0; i < entries.length; i += PUSH_BATCH) {
    const body = entries.slice(i, i + PUSH_BATCH).map(e => ({ user_id: userId, key: e.key, data: e.data, updated_at: e.updated_at }));
    await call(fetchImpl, `${url}/rest/v1/entries?on_conflict=user_id,key`, {
      method: 'POST',
      headers: headers(key, token, { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify(body),
    });
  }
}

/**
 * 한 번 동기화: 서버에서 바뀐 줄을 받아 합치고, 이 기기에서 바뀐 줄을 올린다.
 * push=false 이면 받기만 한다 (약관 동의 전에는 아무것도 올리지 않는다).
 * 반환: { state, meta, pulled(받은 줄 수), pushed(올린 줄 수) }
 */
export async function syncOnce(conn, local, meta, { push: doPush = true, now = Date.now } = {}) {
  const c = { fetchImpl: (...a) => fetch(...a), ...conn };
  const m = meta?.userId === c.userId ? structuredClone(meta) : freshMeta(c.userId);
  const full = !m.cursor || now() - (m.fullAt || 0) > FULL_PULL_MS;
  const rows = await pullAll(c, full ? null : m.cursor);
  if (full) m.fullAt = now();
  let state = local;
  if (rows.length) {
    state = S.mergeStates(local, entriesToState(rows));
    for (const r of rows) m.known[r.key] = Math.max(m.known[r.key] || 0, Number(r.updated_at) || 0);
    const last = rows[rows.length - 1];
    m.cursor = { at: last.server_at, key: last.key };
  }
  let pushed = 0;
  if (doPush) {
    const todo = pendingEntries(state, m);
    if (todo.length) {
      await push(c, todo);
      for (const e of todo) m.known[e.key] = e.updated_at;
      pushed = todo.length;
    }
  }
  m.lastSyncedAt = now();
  return { state, meta: m, pulled: rows.length, pushed };
}

/** 회원 탈퇴: 서버의 계정과 모든 기록을 지운다 (데이터베이스 함수 delete_my_account) */
export async function deleteAccount({ url, key, token, fetchImpl = (...a) => fetch(...a) }) {
  await call(fetchImpl, `${url}/rest/v1/rpc/delete_my_account`, {
    method: 'POST',
    headers: headers(key, token, { 'Content-Type': 'application/json' }),
    body: '{}',
  });
}
