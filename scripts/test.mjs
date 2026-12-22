// 데이터 모델·병합·계정 동기화·로그인 테스트 (외부 패키지 없음): node scripts/test.mjs
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import * as S from '../web/store.js';
import * as Cloud from '../web/cloud.js';
import { createAuth, parseRedirect, linkErrorMessage, AUTH_KEY } from '../web/auth.js';

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const session = (over = {}) => ({
  ...S.newSession('2026-11-16', 1000),
  strokes: { free: 200, back: 50, breast: 0, other: 0 }, reps: 10, minutes: 35,
  ...over,
});

// ---------- 데이터 모델 ----------

test('날짜 도우미: 월요일 시작 주', () => {
  assert.equal(S.startOfWeek('2026-11-24'), '2026-11-23');
  assert.equal(S.startOfWeek('2026-11-23'), '2026-11-23');
  assert.equal(S.startOfWeek('2026-11-29'), '2026-11-23');
  assert.equal(S.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(S.isValidDate('2026-02-30'), false);
  assert.equal(S.longDate('2026-11-24'), '11월 24일 (화)');
});

test('새 기록 id: 12자, 서버 키로 쓸 수 있는 문자만', () => {
  const ids = new Set(Array.from({ length: 2000 }, () => S.newId()));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(S.safeId(S.newId()).length, 12);
});

test('정규화: 총 거리는 영법 합계, 증상이 있으면 확인 필요', () => {
  const s = S.normalizeSession(session({ total: 9999, symptoms: '어깨 뻐근함', status: '완료' }));
  assert.equal(s.total, 250);
  assert.equal(s.status, '확인 필요');
});

test('정규화: 잘못된 값은 고치거나 버린다', () => {
  const st = S.normalizeState({
    sessions: [
      session({ id: 'a', reps: -5, rpe: 99, tags: ['자유형 호흡', '없는 항목', '자유형 호흡'], sink: '이상한 값' }),
      session({ id: 'a' }), // 중복
      session({ id: 'b', date: '2026-13-01' }), // 잘못된 날짜
      null,
    ],
    reviews: { '2026-11-17': {}, '2026-11-16': { done: true } }, // 17일은 월요일이 아님
  });
  assert.equal(st.sessions.length, 1);
  const [s] = st.sessions;
  assert.equal(s.reps, 0);
  assert.equal(s.rpe, 10);
  assert.deepEqual(s.tags, ['자유형 호흡']);
  assert.equal(s.sink, '미확인');
  assert.deepEqual(Object.keys(st.reviews), ['2026-11-16']);
  assert.throws(() => S.normalizeState({ hello: 1 }));
});

test('통계: 연습 예정은 빠진다', () => {
  const t = S.totals([session(), session({ id: 'p', status: '연습 예정', strokes: { free: 500, back: 0, breast: 0, other: 0 } })].map(S.normalizeSession));
  assert.equal(t.distance, 250);
  assert.equal(t.count, 1);
  assert.equal(t.free, 200);
});

test('백업: 이전 Swimnote 파일과 레인로그 파일을 모두 읽는다', () => {
  const legacy = JSON.stringify({ app: 'swimnote', version: 1, state: { sessions: [{ ...session({ id: 'old' }), createdAt: undefined, updatedAt: undefined, total: 250 }], reviews: {} } });
  const st = S.parseBackup(legacy);
  assert.equal(st.sessions[0].id, 'old');
  assert.equal(st.sessions[0].updatedAt, 0);
  const again = S.parseBackup(S.makeBackup(st));
  assert.equal(S.canonical(again), S.canonical(st));
  assert.throws(() => S.parseBackup('{"app":"other","state":{}}'), /레인로그/);
  assert.throws(() => S.parseBackup('not json'), /JSON/);
});

test('이 기기 저장: 저장한 그대로 불러오고, 이전 Swimnote 저장값도 읽는다', () => {
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  assert.equal(S.loadLocal(storage).sessions.length, 0);
  mem.set('swimnote-personal-v1', JSON.stringify({ state: { sessions: [session({ id: 'legacy' })], reviews: {} }, revision: 3 }));
  assert.equal(S.loadLocal(storage).sessions[0].id, 'legacy');
  const st = S.normalizeState({ sessions: [session({ id: 'x' })], reviews: {} });
  S.saveLocal(st, storage);
  assert.equal(S.loadLocal(storage).sessions[0].id, 'x');
  mem.set(S.STORAGE_KEY, '{broken');
  assert.equal(S.loadLocal(storage).sessions[0].id, 'legacy'); // 손상되면 이전 버전 값으로
  assert.equal(mem.get(`${S.STORAGE_KEY}:corrupt`), '{broken'); // 손상된 원본은 보관
});

// ---------- 병합 ----------

const base = () => S.normalizeState({ sessions: [], reviews: {} });

test('병합: 양쪽 기록을 합치고 최근 수정이 이긴다', () => {
  const a = S.normalizeState({ sessions: [session({ id: '1', memo: 'A', updatedAt: 10 }), session({ id: '2', updatedAt: 5 })], reviews: {} });
  const b = S.normalizeState({ sessions: [session({ id: '1', memo: 'B', updatedAt: 20 }), session({ id: '3', updatedAt: 5 })], reviews: {} });
  const m = S.mergeStates(a, b);
  assert.deepEqual(m.sessions.map(s => s.id).sort(), ['1', '2', '3']);
  assert.equal(m.sessions.find(s => s.id === '1').memo, 'B');
  assert.equal(S.canonical(S.mergeStates(a, b)), S.canonical(S.mergeStates(b, a)), '순서와 무관');
  assert.equal(S.canonical(S.mergeStates(m, m)), S.canonical(m), '여러 번 해도 같음');
});

test('병합: 삭제는 퍼지고, 삭제 뒤에 다시 고친 기록은 남는다', () => {
  const a = S.normalizeState({ sessions: [session({ id: '1', updatedAt: 10 })], reviews: {} });
  const b = S.normalizeState({ sessions: [], reviews: {}, deleted: { 1: 15 } });
  assert.equal(S.mergeStates(a, b).sessions.length, 0);
  const restored = S.normalizeState({ sessions: [session({ id: '1', updatedAt: 20 })], reviews: {} });
  assert.equal(S.mergeStates(restored, b).sessions.length, 1);
});

test('병합: 주간 복기와 설정도 최근 것이 이긴다', () => {
  const a = base(), b = base();
  a.reviews['2026-11-16'] = { ...S.blankReview(), changes: 'A', updatedAt: 1 };
  b.reviews['2026-11-16'] = { ...S.blankReview(), changes: 'B', updatedAt: 2 };
  a.settings = { ...S.defaultSettings(), name: '폰', updatedAt: 5 };
  b.settings = { ...S.defaultSettings(), name: 'PC', updatedAt: 3 };
  const m = S.mergeStates(a, b);
  assert.equal(m.reviews['2026-11-16'].changes, 'B');
  assert.equal(m.settings.name, '폰');
});

test('정규화: 서버 키로 쓸 수 없는 id 문자는 바꾸고, 신경 쓴 부분은 항상 같은 순서', () => {
  const st = S.normalizeState({ sessions: [session({ id: 'a b/c', tags: ['발차기 타이밍', '자유형 호흡'] })], reviews: {}, deleted: { 'x y': 5 } });
  assert.equal(st.sessions[0].id, 'a_b_c');
  assert.deepEqual(st.sessions[0].tags, ['자유형 호흡', '발차기 타이밍']);
  assert.deepEqual(st.deleted, { x_y: 5 });
});

test('병합: 약관 동의도 최근 것이 이긴다', () => {
  const a = base(), b = base();
  a.consent = { v: 1, agreedAt: 5, health: false, updatedAt: 5 };
  b.consent = { v: 1, agreedAt: 5, health: true, updatedAt: 9 };
  assert.equal(S.mergeStates(a, b).consent.health, true);
  assert.equal(S.hasConsent(S.blankState().consent), false);
  assert.equal(S.hasConsent(a.consent), true);
});

// ---------- 서버 저장 형식 (압축) ----------

const fullSession = () => S.normalizeSession(session({
  id: 'full', status: '복습 필요', strokes: { free: 300, back: 50, breast: 25, other: 0 }, reps: 20, minutes: 45, rpe: 7,
  breath: '오른쪽, 3스트로크', sink: '자주 느낌', kick: '두 번', difficulty: '후반에 호흡이 급해짐', memo: '메모 🏊 "따옴표"',
  tags: ['발차기 타이밍', '자유형 호흡'], symptoms: '', reflection: '다음엔 50m', createdAt: 1764000000000, updatedAt: 1764000000500,
}));

test('압축: 기록·복기·설정·동의가 그대로 되돌아온다', () => {
  const samples = [
    fullSession(),
    S.normalizeSession(session({ id: 'min', strokes: { free: 0, back: 0, breast: 0, other: 0 }, reps: 0, minutes: 0, updatedAt: 3 })),
    S.normalizeSession(session({ id: 'sym', symptoms: '어깨 뻐근함', reps: 0, updatedAt: 4 })), // 거리는 있지만 반복 0회
    S.normalizeSession(session({ id: 'plan', date: '2026-12-31', status: '연습 예정', strokes: { free: 0, back: 0, breast: 0, other: 100 }, updatedAt: 5 })),
  ];
  for (const s of samples) {
    assert.deepEqual(Cloud.unpackSession(s.id, JSON.parse(JSON.stringify(Cloud.packSession(s))), s.updatedAt), s, s.id);
  }
  const reviews = [
    S.normalizeReview({ ...S.blankReview(), changes: '달라짐', summary: '요약', done: true, updatedAt: 9,
      focus: [{ title: '', memo: '', status: '연습 예정' }, { title: '킥판', memo: '무릎', status: '진행 중' }],
      assessments: { breath: { value: 'improved', note: '고개' }, sink: { value: 'unverified', note: '' }, kick: { value: 'harder', note: '' } } }),
    S.normalizeReview({ ...S.blankReview(), updatedAt: 2 }),
  ];
  for (const r of reviews) assert.deepEqual(Cloud.unpackReview(JSON.parse(JSON.stringify(Cloud.packReview(r))), r.updatedAt), r);
  const settings = [
    S.normalizeSettings({ ...S.defaultSettings(), updatedAt: 3 }),
    S.normalizeSettings({ name: '수영러', routine: { free: 500, back: 100, breast: 0, other: 25, minutes: 50 }, baseline: { free: '25m', back: '', breast: '' }, updatedAt: 4 }),
  ];
  for (const st of settings) assert.deepEqual(Cloud.unpackSettings(Cloud.packSettings(st), st.updatedAt), st);
  const consent = S.normalizeConsent({ v: 1, agreedAt: 10, health: true, updatedAt: 10 });
  assert.deepEqual(Cloud.unpackConsent(Cloud.packConsent(consent), 10), consent);
});

test('압축: 빈 값·기본값은 저장하지 않아 작다', () => {
  const plain = S.normalizeSession(session({ id: 'p', reps: 10 })); // 250m, 35분, 나머지 기본값
  const packed = JSON.stringify(Cloud.packSession(plain));
  assert.equal(packed, '{"d":"2026-11-16","s":[200,50],"m":35,"c":1000}');
  const full = fullSession();
  const ratio = JSON.stringify(Cloud.packSession(full)).length / JSON.stringify(full).length;
  assert.ok(ratio < 0.6, `압축 비율 ${ratio.toFixed(2)}`);
  assert.equal(JSON.stringify(Cloud.packSettings(S.defaultSettings())), '{}');
  assert.equal(JSON.stringify(Cloud.packReview(S.blankReview())), '{}');
});

test('서버 줄 변환: 삭제 표시·복기·설정, 기본값은 보내지 않는다', () => {
  const st = S.normalizeState({
    sessions: [session({ id: 'a', updatedAt: 7 })], deleted: { gone: 9 },
    reviews: { '2026-11-16': { ...S.blankReview(), changes: 'x', updatedAt: 8 } }, settings: S.defaultSettings(),
  });
  const e = Cloud.stateToEntries(st);
  assert.deepEqual([...e.keys()].sort(), ['r:2026-11-16', 's:a', 's:gone']);
  assert.equal(e.get('s:gone').data, null);
  const back = Cloud.entriesToState([...e.values()]);
  assert.equal(S.canonical(back), S.canonical(st));
});

// ---------- 가짜 Supabase (PostgREST + 행 수준 보안 흉내) ----------

function fakeSupabase() {
  const rows = new Map(); // `${user}|${key}` → row
  const tokens = new Map([['tok-me', 'user-me'], ['tok-other', 'user-other']]);
  let clock = Date.parse('2026-12-01T00:00:00Z'), micro = 0;
  const stamp = () => { micro += 7; return new Date(clock + Math.floor(micro / 1000)).toISOString().replace('Z', `${String(micro % 1000).padStart(3, '0')}+00:00`); };
  const json = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  let pushes = 0, pushedRows = 0, rejected = 0;
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const unq = v => v.replace(/^"|"$/g, '');
  const handler = async (url, opts = {}) => {
    const u = new URL(url);
    const user = tokens.get((opts.headers?.Authorization || '').replace('Bearer ', ''));
    if (opts.headers?.apikey !== 'sb_publishable_test') return json({ message: 'Invalid API key' }, 401);
    if (!user) return json({ message: 'JWT expired' }, 401);
    if (u.pathname === '/rest/v1/rpc/delete_my_account') {
      for (const k of [...rows.keys()]) if (k.startsWith(`${user}|`)) rows.delete(k);
      tokens.forEach((v, t) => v === user && tokens.delete(t));
      return json(null, 204);
    }
    if (u.pathname !== '/rest/v1/entries') return json({ message: 'not found' }, 404);
    if ((opts.method || 'GET') === 'GET') {
      const q = u.searchParams;
      let list = [...rows.values()].filter(r => r.user_id === user && (!q.get('user_id') || q.get('user_id') === `eq.${r.user_id}`));
      const or = q.get('or');
      if (or) {
        const m = /^\(server_at\.gt\.("[^"]+"),and\(server_at\.eq\.("[^"]+"),key\.gt\.("[^"]+")\)\)$/.exec(or);
        assert.ok(m, `or 필터 형식: ${or}`);
        const [at, key] = [unq(m[1]), unq(m[3])];
        list = list.filter(r => r.server_at > at || (r.server_at === at && r.key > key));
      }
      assert.equal(q.get('order'), 'server_at.asc,key.asc');
      list.sort((a, b) => cmp(a.server_at, b.server_at) || cmp(a.key, b.key));
      return json(list.slice(0, Number(q.get('limit') || 1e9)).map(({ key, data, updated_at, server_at }) => ({ key, data, updated_at, server_at })));
    }
    if (opts.method === 'POST') {
      assert.equal(u.searchParams.get('on_conflict'), 'user_id,key');
      const body = JSON.parse(opts.body);
      pushes++;
      for (const r of body) {
        if (r.user_id !== user) return json({ message: 'new row violates row-level security policy' }, 403);
        const id = `${user}|${r.key}`, old = rows.get(id);
        pushedRows++;
        // 서버 트리거와 같은 규칙: 더 오래된 수정은 무시, 같은 시각이면 삭제가 이긴다
        if (old && (r.updated_at < old.updated_at || (r.updated_at === old.updated_at && (old.data === null || r.data === old.data)))) { rejected++; continue; }
        rows.set(id, { ...r, server_at: stamp() });
      }
      return json(null, 201);
    }
    return json({ message: 'method' }, 405);
  };
  return { handler, rows, tokens, stats: () => ({ pushes, pushedRows, rejected }), tick: ms => { clock += ms; } };
}

const conn = (sb, over = {}) => ({ url: 'https://test.supabase.co', key: 'sb_publishable_test', token: 'tok-me', userId: 'user-me', fetchImpl: sb.handler, ...over });

test('계정 동기화: 휴대폰과 PC가 같은 기록으로 맞춰진다', async () => {
  const sb = fakeSupabase();
  let phone = S.normalizeState({ sessions: [session({ id: 'phone-1', memo: '폰에서', updatedAt: 100 })], reviews: {} });
  let pc = S.normalizeState({ sessions: [session({ id: 'pc-1', memo: 'PC에서', updatedAt: 200 })], reviews: {} });
  let mPhone = Cloud.freshMeta('user-me'), mPc = Cloud.freshMeta('user-me');
  ({ state: phone, meta: mPhone } = await Cloud.syncOnce(conn(sb), phone, mPhone));
  ({ state: pc, meta: mPc } = await Cloud.syncOnce(conn(sb), pc, mPc));
  ({ state: phone, meta: mPhone } = await Cloud.syncOnce(conn(sb), phone, mPhone));
  assert.deepEqual(phone.sessions.map(s => s.id).sort(), ['pc-1', 'phone-1']);
  assert.equal(S.canonical(phone), S.canonical(pc));
  assert.equal(phone.sessions.find(s => s.id === 'pc-1').memo, 'PC에서');
});

test('계정 동기화: 바뀐 것만 올리고, 바뀐 것이 없으면 아무것도 올리지 않는다', async () => {
  const sb = fakeSupabase();
  const many = S.normalizeState({ sessions: Array.from({ length: 30 }, (_, i) => session({ id: `s${i}`, updatedAt: 10 + i })), reviews: {} });
  let { state, meta } = await Cloud.syncOnce(conn(sb), many, null);
  assert.equal(sb.stats().pushedRows, 30);
  ({ state, meta } = await Cloud.syncOnce(conn(sb), state, meta));
  assert.equal(sb.stats().pushedRows, 30, '두 번째에는 올릴 것 없음');
  const edited = structuredClone(state);
  edited.sessions.find(s => s.id === 's3').memo = '수정';
  edited.sessions.find(s => s.id === 's3').updatedAt = 999;
  const r = await Cloud.syncOnce(conn(sb), S.normalizeState(edited), meta);
  assert.equal(r.pushed, 1);
  assert.equal(sb.stats().pushedRows, 31);
});

test('계정 동기화: 삭제가 다른 기기에 퍼지고, 오래된 수정은 서버가 무시한다', async () => {
  const sb = fakeSupabase();
  const both = S.normalizeState({ sessions: [session({ id: 'a', updatedAt: 1 }), session({ id: 'b', updatedAt: 1 })], reviews: {} });
  let pc = await Cloud.syncOnce(conn(sb), both, null);
  const phoneState = S.normalizeState({ ...both, sessions: both.sessions.filter(s => s.id !== 'a'), deleted: { a: 50 } });
  await Cloud.syncOnce(conn(sb), phoneState, null);
  pc = await Cloud.syncOnce(conn(sb), pc.state, pc.meta);
  assert.deepEqual(pc.state.sessions.map(s => s.id), ['b']);
  // 오래 꺼져 있던 기기가 예전 버전을 올려도 서버의 최신 줄은 그대로
  const stale = S.normalizeState({ sessions: [session({ id: 'b', memo: '옛날', updatedAt: 0.5 }), session({ id: 'a', updatedAt: 1 })], reviews: {} });
  const r = await Cloud.syncOnce(conn(sb), stale, null);
  assert.deepEqual(r.state.sessions.map(s => s.id), ['b'], '받은 삭제 표시가 이긴다');
  assert.equal(sb.rows.get('user-me|s:a').data, null);
});

test('계정 동기화: 약관 동의 전에는 받기만 하고 올리지 않는다', async () => {
  const sb = fakeSupabase();
  const local = S.normalizeState({ sessions: [session({ id: 'x', updatedAt: 5 })], reviews: {} });
  const r = await Cloud.syncOnce(conn(sb), local, null, { push: false });
  assert.equal(r.pushed, 0);
  assert.equal(sb.rows.size, 0);
  assert.equal(Cloud.pendingEntries(r.state, r.meta).length, 1);
});

test('계정 동기화: 1000줄이 넘어도 나눠서 모두 받는다', async () => {
  const sb = fakeSupabase();
  const big = S.normalizeState({ sessions: Array.from({ length: 2345 }, (_, i) => session({ id: `n${i}`, date: S.addDays('2020-01-01', i % 2000), updatedAt: 5 + i })), reviews: {} });
  await Cloud.syncOnce(conn(sb), big, null);
  const fresh = await Cloud.syncOnce(conn(sb), S.blankState(), null);
  assert.equal(fresh.state.sessions.length, 2345);
  assert.equal(fresh.pulled, 2345);
  const again = await Cloud.syncOnce(conn(sb), fresh.state, fresh.meta);
  assert.equal(again.pulled, 0, '커서 이후에 바뀐 것만 받는다');
  const week = await Cloud.syncOnce(conn(sb), again.state, again.meta, { now: () => Date.now() + 8 * 86400000 });
  assert.equal(week.pulled, 2345, '일주일에 한 번은 처음부터 다시 확인');
});

test('계정 동기화: 다른 사람의 기록은 보이지 않는다', async () => {
  const sb = fakeSupabase();
  await Cloud.syncOnce(conn(sb), S.normalizeState({ sessions: [session({ id: 'mine', updatedAt: 1 })], reviews: {} }), null);
  const other = await Cloud.syncOnce(conn(sb, { token: 'tok-other', userId: 'user-other' }), S.blankState(), null);
  assert.equal(other.state.sessions.length, 0);
  await assert.rejects(Cloud.syncOnce(conn(sb, { token: 'tok-other' }), S.normalizeState({ sessions: [session({ id: 'z', updatedAt: 1 })], reviews: {} }), null), e => e.code === 'permission');
});

test('바퀴 수: 한 바퀴 = 50m, 연습 예정은 세지 않음', () => {
  assert.equal(S.laps(350), 7);
  assert.equal(S.laps(275), 5.5);
  assert.equal(S.laps(0), 0);
  assert.equal(S.laps(350, 25), 14);
  const list = [session({ id: 'a', strokes: { free: 250, back: 50, breast: 0, other: 0 } }), session({ id: 'b', status: '연습 예정', strokes: { free: 500, back: 0, breast: 0, other: 0 } })].map(S.normalizeSession);
  assert.equal(S.totals(list).laps, 6);
  assert.equal(S.totals(list, 25).laps, 12);
  const st = S.normalizeSettings({ lap: 25, updatedAt: 1 });
  assert.equal(st.lap, 25);
  assert.equal(S.normalizeSettings({ lap: 33 }).lap, 50);
  assert.equal(Cloud.unpackSettings(Cloud.packSettings(st), 1).lap, 25);
  assert.deepEqual(Cloud.packSettings(S.defaultSettings()), {}, '기본값이면 아무것도 저장하지 않는다');
});

test('계정 동기화: 오류를 알아듣게 알려준다', async () => {
  const sb = fakeSupabase();
  await assert.rejects(Cloud.syncOnce(conn(sb, { token: 'expired' }), base(), null), e => e.code === 'auth');
  await assert.rejects(Cloud.syncOnce(conn(sb, { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), base(), null), e => e.code === 'offline');
  await assert.rejects(Cloud.syncOnce(conn(sb, { fetchImpl: async () => new Response('{"message":"boom"}', { status: 500 }) }), base(), null), e => e.code === 'http' && /500/.test(e.message));
  // 1인당 저장 한도(5MB)를 넘으면 서버 트리거가 'entries: storage limit'으로 거절한다 (PostgREST는 400)
  const full = JSON.stringify({ code: 'P0001', details: '5243000 of 5242880 bytes', hint: null, message: 'entries: storage limit' });
  const limited = async (url, o = {}) => (o.method === 'POST' ? new Response(full, { status: 400 }) : sb.handler(url, o));
  await assert.rejects(Cloud.syncOnce(conn(sb, { fetchImpl: limited }), S.normalizeState({ sessions: [session({ id: 'one-more', updatedAt: 1 })], reviews: {} }), null), e => e.code === 'limit' && /5MB/.test(e.message) && /이 기기에 그대로/.test(e.message));
});

test('회원 탈퇴: 서버의 기록이 모두 지워진다', async () => {
  const sb = fakeSupabase();
  await Cloud.syncOnce(conn(sb), S.normalizeState({ sessions: [session({ id: 'm', updatedAt: 1 })], reviews: {} }), null);
  await Cloud.syncOnce(conn(sb, { token: 'tok-other', userId: 'user-other' }), S.normalizeState({ sessions: [session({ id: 'o', updatedAt: 1 })], reviews: {} }), null);
  await Cloud.deleteAccount(conn(sb));
  assert.deepEqual([...sb.rows.keys()], ['user-other|s:o']);
});

test('동기화 상태: 다른 계정의 상태는 쓰지 않는다', () => {
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  Cloud.saveMeta({ ...Cloud.freshMeta('a'), known: { 's:x': 5 } }, storage);
  assert.equal(Cloud.loadMeta(storage, 'a').known['s:x'], 5);
  assert.deepEqual(Cloud.loadMeta(storage, 'b').known, {});
});

// ---------- 로그인 (가짜 Supabase Auth) ----------

function fakeAuthServer(clock = Date.now) {
  const codes = new Map();
  let refreshCount = 0, rotated = new Set();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const user = { id: 'user-me', email: 'me@example.com', app_metadata: { provider: 'kakao' }, user_metadata: { full_name: '수영러', avatar_url: 'https://x/y.png' },
    identities: [{ identity_id: 'idn-kakao', id: '12345', provider: 'kakao', identity_data: { email: 'me@example.com' } }] };
  const linkCodes = new Map();
  const tokenBody = n => ({ access_token: `at-${n}`, refresh_token: `rt-${n}`, expires_in: 3600, expires_at: Math.floor(clock() / 1000) + 3600, token_type: 'bearer', user });
  const handler = async (url, opts = {}) => {
    const u = new URL(url);
    if (opts.headers?.apikey !== 'sb_publishable_test') return json({ msg: 'no api key' }, 401);
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'pkce') {
      const c = codes.get(body.auth_code);
      if (!c) return json({ error: 'invalid_grant' }, 400);
      const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(body.code_verifier))).toString('base64url');
      if (digest !== c) return json({ error: 'invalid_grant', error_description: 'code challenge does not match' }, 400);
      codes.delete(body.auth_code);
      return json(tokenBody(0));
    }
    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token') {
      if (rotated.has(body.refresh_token) || !/^rt-/.test(body.refresh_token)) return json({ error: 'invalid_grant', error_description: 'Invalid Refresh Token: Already Used' }, 400);
      rotated.add(body.refresh_token);
      return json(tokenBody(++refreshCount));
    }
    if (u.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    if (!/^Bearer at-\d+$/.test(opts.headers?.Authorization || '')) return json({ code: 401, error_code: 'bad_jwt' }, 401);
    if (u.pathname === '/auth/v1/user') return json(user);
    if (u.pathname === '/auth/v1/user/identities/authorize') {
      if (u.searchParams.get('skip_http_redirect') !== 'true') return json({ msg: 'would redirect' }, 302);
      linkCodes.set(u.searchParams.get('provider'), u.searchParams.get('code_challenge'));
      return json({ url: `https://accounts.example.com/auth?p=${u.searchParams.get('provider')}` });
    }
    if (u.pathname.startsWith('/auth/v1/user/identities/') && opts.method === 'DELETE') {
      if (user.identities.length < 2) return json({ code: 422, error_code: 'single_identity_not_deletable', msg: 'User must have at least 1 identity after unlinking' }, 422);
      user.identities = user.identities.filter(i => i.identity_id !== decodeURIComponent(u.pathname.split('/').pop()));
      return new Response(null, { status: 200 });
    }
    return json({ msg: 'not found' }, 404);
  };
  // 연결 화면에서 동의하고 돌아온 것처럼: 계정에 로그인 방법을 붙이고 교환 코드를 만든다
  const approveLink = (provider, code) => {
    user.identities.push({ identity_id: `idn-${provider}`, id: '999', provider, identity_data: { email: 'swim@gmail.com' } });
    codes.set(code, linkCodes.get(provider));
  };
  return { handler, codes, approveLink, user, refreshes: () => refreshCount };
}

const memStorage = () => {
  const mem = new Map();
  return { mem, getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
};

test('로그인: PKCE로 로그인하고, 만료가 가까우면 토큰을 갱신한다', async () => {
  let now = Date.now();
  const srv = fakeAuthServer(() => now);
  const storage = memStorage();
  const auth = createAuth({ url: 'https://test.supabase.co', key: 'sb_publishable_test', storage, fetchImpl: srv.handler, cryptoImpl: webcrypto, now: () => now });
  const link = new URL(await auth.loginUrl('kakao', 'https://me.github.io/lanelog/'));
  assert.equal(link.pathname, '/auth/v1/authorize');
  assert.equal(link.searchParams.get('provider'), 'kakao');
  assert.equal(link.searchParams.get('redirect_to'), 'https://me.github.io/lanelog/');
  assert.equal(link.searchParams.get('code_challenge_method'), 's256');
  srv.codes.set('code-1', link.searchParams.get('code_challenge')); // 카카오 로그인 후 서버가 발급한 코드
  const s = await auth.finishLogin('code-1');
  assert.deepEqual(s.user, { id: 'user-me', name: '수영러', email: 'me@example.com', provider: 'kakao' });
  assert.equal(auth.load().access_token, 'at-0');
  assert.equal(await auth.getAccessToken(), 'at-0');
  now += 3590 * 1000; // 만료 10초 전
  assert.equal(await auth.getAccessToken(), 'at-1');
  assert.equal(await auth.getAccessToken(), 'at-1', '새 토큰은 그대로 쓴다');
  assert.equal(await auth.getAccessToken({ force: true }), 'at-2', '서버가 거절하면 강제로 갱신');
  await assert.rejects(auth.finishLogin('code-1'), e => e.code === 'verifier', '같은 코드를 두 번 쓰지 못한다');
  await auth.signOut();
  assert.equal(storage.getItem(AUTH_KEY), null);
});

test('Play 심사용 로그인: 발급된 계정만 세션을 저장한다', async () => {
  const storage = memStorage();
  let approved = false;
  const auth = createAuth({
    url: 'https://test.supabase.co', key: 'sb_publishable_test', storage,
    fetchImpl: async (url, opts) => {
      assert.equal(url, 'https://test.supabase.co/auth/v1/token?grant_type=password');
      assert.equal(opts.method, 'POST');
      assert.deepEqual(JSON.parse(opts.body), { email: 'review@example.com', password: 'test password' });
      return Response.json({
        access_token: 'at', refresh_token: 'rt',
        user: { id: 'review-user', app_metadata: { provider: 'email', play_review: approved } },
      });
    },
  });
  await assert.rejects(auth.signInForReview(' review@example.com ', 'test password'), e => e.code === 'review-account');
  assert.equal(auth.load(), null);
  approved = true;
  const s = await auth.signInForReview(' review@example.com ', 'test password');
  assert.equal(s.user.id, 'review-user');
  assert.deepEqual(auth.load(), s);
  assert.equal(await auth.getAccessToken(), 'at');
  assert.ok(!storage.getItem(AUTH_KEY).includes('test password'));
});

test('계정 연결: Google을 붙이고, 목록을 읽고, 끊는다', async () => {
  const srv = fakeAuthServer();
  const storage = memStorage();
  const auth = createAuth({ url: 'https://test.supabase.co', key: 'sb_publishable_test', storage, fetchImpl: srv.handler, cryptoImpl: webcrypto });
  const login = new URL(await auth.loginUrl('kakao', 'https://me.github.io/lanelog/'));
  assert.deepEqual(auth.flow(), { provider: 'kakao', link: false });
  srv.codes.set('c-login', login.searchParams.get('code_challenge'));
  await auth.finishLogin('c-login');
  assert.equal(auth.flow(), null);
  assert.deepEqual(await auth.identities(), [{ id: 'idn-kakao', provider: 'kakao', email: 'me@example.com' }]);
  await assert.rejects(auth.unlink('idn-kakao'), e => e.code === 'unlink' && /하나뿐/.test(e.message), '하나뿐이면 끊지 못한다');

  const url = await auth.linkUrl('google', 'https://me.github.io/lanelog/');
  assert.equal(url, 'https://accounts.example.com/auth?p=google');
  assert.deepEqual(auth.flow(), { provider: 'google', link: true });
  srv.approveLink('google', 'c-link');
  const s = await auth.finishLogin('c-link');
  assert.equal(s.user.id, 'user-me', '같은 계정 그대로');
  assert.equal(s.user.provider, 'kakao', '연결해도 로그인한 방법은 그대로 카카오');
  assert.deepEqual((await auth.identities()).map(i => i.provider), ['kakao', 'google']);
  await auth.unlink('idn-google');
  assert.deepEqual((await auth.identities()).map(i => i.provider), ['kakao']);
  await assert.rejects(auth.linkUrl('naver', 'https://x/'), e => e.code === 'provider');

  // Google로 로그인하면 계정 카드에 Google로 보인다 (서버의 첫 로그인 방법이 카카오여도)
  const g = new URL(await auth.loginUrl('google', 'https://me.github.io/lanelog/'));
  srv.codes.set('c-google', g.searchParams.get('code_challenge'));
  assert.equal((await auth.finishLogin('c-google')).user.provider, 'google');
});

test('계정 연결: 실패하고 돌아왔을 때 안내', () => {
  const taken = parseRedirect('?error=invalid_request&error_code=identity_already_exists&error_description=Identity+is+already+linked+to+another+user');
  assert.equal(taken.errorCode, 'identity_already_exists');
  assert.match(linkErrorMessage(taken, 'google'), /이 Google 계정은 이미 다른 레인로그 계정/);
  assert.match(linkErrorMessage(parseRedirect('?error=access_denied'), 'kakao'), /취소/);
  assert.match(linkErrorMessage(parseRedirect('', '#error=server_error&error_description=boom'), 'google'), /Google 계정을 연결하지 못했어요.*boom/);
});

test('로그인: 갱신 토큰이 무효면 로그아웃 상태로', async () => {
  const srv = fakeAuthServer();
  const storage = memStorage();
  storage.setItem(AUTH_KEY, JSON.stringify({ access_token: 'old', refresh_token: 'revoked', expires_at: 1, user: { id: 'user-me' } }));
  const auth = createAuth({ url: 'https://test.supabase.co', key: 'sb_publishable_test', storage, fetchImpl: srv.handler, cryptoImpl: webcrypto });
  await assert.rejects(auth.getAccessToken(), e => e.code === 'expired');
  assert.equal(auth.load(), null);
  const offline = createAuth({ url: 'https://x', key: 'k', storage: memStorage(), fetchImpl: async () => { throw new TypeError('x'); }, cryptoImpl: webcrypto });
  await assert.rejects(offline.getAccessToken(), e => e.code === 'signed-out');
});

test('로그인: 돌아온 주소 읽기', () => {
  assert.deepEqual(parseRedirect('?code=abc'), { code: 'abc' });
  assert.equal(parseRedirect('', '#/home'), null);
  assert.match(parseRedirect('?error=access_denied&error_description=User%20cancelled').error, /취소/);
  assert.match(parseRedirect('', '#error=server_error&error_description=Unable+to+exchange').error, /Unable to exchange/);
});

// ---------- 배포 파일 ----------

test('오프라인 저장 목록(sw.js ASSETS)의 파일이 모두 있음', async () => {
  const { readFile, access } = await import('node:fs/promises');
  const sw = await readFile(new URL('../web/sw.js', import.meta.url), 'utf8');
  const list = /const ASSETS = \[([\s\S]*?)\];/.exec(sw)[1].match(/'\.\/[^']*'/g).map(x => x.slice(3, -1)).filter(Boolean);
  assert.ok(list.includes('delete-account.html'));
  for (const f of list) await access(new URL(`../web/${f}`, import.meta.url));
});

test('문의처: 지원 이메일이 있고, 카카오톡 주소는 비었거나 채널 1:1 채팅 주소', async () => {
  const C = await import('../web/config.js');
  assert.match(C.SUPPORT_EMAIL, /^[^@\s]+@[^@\s]+\.[a-z]+$/);
  if (C.KAKAO_CHANNEL_URL) assert.match(C.KAKAO_CHANNEL_URL, /^https:\/\/pf\.kakao\.com\/_[A-Za-z0-9]+\/chat$/);
});

test('개발자 이름이 안내 문서와 index.html에도 모두 적혀 있음', async () => {
  const { readFile } = await import('node:fs/promises');
  const C = await import('../web/config.js');
  assert.ok(C.DEVELOPERS.length > 0);
  for (const f of ['index.html', 'privacy.html', 'terms.html', 'delete-account.html']) {
    const html = await readFile(new URL(`../web/${f}`, import.meta.url), 'utf8');
    for (const n of C.DEVELOPERS) assert.ok(html.includes(n), `${f}에 ${n}이(가) 없어요`);
  }
});

for (const [name, fn] of tests) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    console.error(`FAIL ${name}`);
    console.error(e);
    process.exitCode = 1;
  }
}
console.log(`\n${passed}/${tests.length} 통과`);
