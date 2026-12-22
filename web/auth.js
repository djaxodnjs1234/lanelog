// 레인로그 로그인: Supabase Auth의 소셜 로그인(카카오·Google)과 Play 심사용 계정.
// 로그인 상태(토큰)는 이 기기의 브라우저 저장소에만 둔다.
// 계정 연결: 로그인한 상태에서 다른 로그인 방법(카카오·Google)을 같은 계정에 붙인다 (Supabase의 수동 연결).
// DOM에 의존하지 않으므로 Node 테스트에서도 그대로 불러온다.

export const AUTH_KEY = 'lanelog:auth';
const VERIFIER_KEY = 'lanelog:pkce';
export const PROVIDERS = { kakao: '카카오', google: 'Google' };

export class AuthError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

const b64url = bytes => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** 로그인 후 돌아온 주소에서 결과를 읽는다: { code } 또는 { error, cancelled, errorCode, detail } 또는 null */
export function parseRedirect(search, hash = '') {
  const q = new URLSearchParams(search);
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const code = q.get('code');
  const error = q.get('error') || h.get('error');
  if (!code && !error) return null;
  if (error) {
    const desc = q.get('error_description') || h.get('error_description') || '';
    const cancelled = /access_denied|cancel/i.test(`${error} ${desc}`);
    return {
      error: cancelled ? '로그인을 취소했어요.' : `로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요.${desc ? ` (${desc})` : ''}`,
      cancelled,
      errorCode: q.get('error_code') || h.get('error_code') || '',
      detail: desc,
    };
  }
  return { code };
}

/** 계정 연결이 실패하고 돌아왔을 때 보여 줄 말 */
export function linkErrorMessage(redirect, provider) {
  const name = PROVIDERS[provider] || '그';
  if (redirect.cancelled) return '계정 연결을 취소했어요.';
  if (redirect.errorCode === 'identity_already_exists' || /already linked/i.test(redirect.detail || '')) {
    return /another user/i.test(redirect.detail || '') || !redirect.detail
      ? `이 ${name} 계정은 이미 다른 레인로그 계정에서 쓰고 있어요. 그 계정의 기록을 백업 파일로 옮기고 탈퇴하면 여기에 연결할 수 있어요.`
      : `이 ${name} 계정은 이미 연결돼 있어요.`;
  }
  return `${name} 계정을 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.${redirect.detail ? ` (${redirect.detail})` : ''}`;
}

export function createAuth({ url, key, storage, fetchImpl = (...a) => fetch(...a), cryptoImpl = globalThis.crypto, locks = globalThis.navigator?.locks, now = () => Date.now() }) {
  const headers = extra => ({ apikey: key, 'Content-Type': 'application/json', ...extra });

  async function request(path, opts) {
    try {
      return await fetchImpl(`${url}${path}`, { cache: 'no-store', ...opts });
    } catch {
      throw new AuthError('인터넷 연결을 확인해 주세요.', 'offline');
    }
  }

  function load() {
    try {
      const s = JSON.parse(storage.getItem(AUTH_KEY) || 'null');
      if (s?.refresh_token && s.access_token && s.user?.id) return s;
    } catch { /* 손상되면 로그아웃 상태 */ }
    return null;
  }
  const save = s => storage.setItem(AUTH_KEY, JSON.stringify(s));
  function clear() {
    storage.removeItem(AUTH_KEY);
    storage.removeItem(VERIFIER_KEY);
  }

  function toSession(body, prev) {
    const u = body.user || {};
    const meta = u.user_metadata || {};
    const name = String(meta.full_name || meta.name || meta.nickname || meta.preferred_username || '').trim().slice(0, 40);
    if (!body.access_token || !body.refresh_token || !(u.id || prev?.user?.id)) throw new AuthError('로그인 응답을 읽지 못했어요.', 'login');
    return {
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      expires_at: Number(body.expires_at) || Math.floor(now() / 1000) + (Number(body.expires_in) || 3600),
      user: u.id
        ? { id: u.id, name, email: u.email || '', provider: u.app_metadata?.provider || '' }
        : prev.user,
    };
  }

  /** 돌아올 때 확인할 값(code_verifier)을 이 기기에 저장하고, 서버에 보낼 code_challenge를 돌려준다 */
  async function newChallenge(flow) {
    if (!PROVIDERS[flow.provider]) throw new AuthError('지원하지 않는 로그인 방식이에요.', 'provider');
    const verifier = b64url(cryptoImpl.getRandomValues(new Uint8Array(48)));
    const digest = await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    storage.setItem(VERIFIER_KEY, JSON.stringify({ verifier, at: now(), ...flow }));
    return b64url(new Uint8Array(digest));
  }

  /** 소셜 로그인 화면 주소 */
  async function loginUrl(provider, redirectTo) {
    const challenge = await newChallenge({ provider });
    const q = new URLSearchParams({ provider, redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: 's256' });
    return `${url}/auth/v1/authorize?${q}`;
  }

  /** 지금 진행 중인 로그인·연결: { provider, link } 또는 null */
  function flow() {
    try {
      const f = JSON.parse(storage.getItem(VERIFIER_KEY) || 'null');
      return f?.verifier ? { provider: f.provider || '', link: f.link === true } : null;
    } catch { return null; }
  }
  const clearFlow = () => storage.removeItem(VERIFIER_KEY);

  async function finishLogin(code) {
    let saved = null;
    try { saved = JSON.parse(storage.getItem(VERIFIER_KEY) || 'null'); } catch { /* 없음 */ }
    if (!saved?.verifier) throw new AuthError('로그인을 시작한 기기 정보가 없어요. 다시 로그인해 주세요.', 'verifier');
    const prev = load();
    const res = await request('/auth/v1/token?grant_type=pkce', {
      method: 'POST', headers: headers(), body: JSON.stringify({ auth_code: code, code_verifier: saved.verifier }),
    });
    storage.removeItem(VERIFIER_KEY);
    if (!res.ok) throw new AuthError(saved.link ? '계정을 연결하지 못했어요. 다시 시도해 주세요.' : '로그인하지 못했어요. 다시 시도해 주세요.', 'login');
    const s = toSession(await res.json());
    // 계정 카드의 'OO 계정으로 로그인'은 실제로 누른 로그인 방법을 보여 준다 (연결할 때는 원래 방법 그대로)
    const used = saved.link ? prev?.user?.provider : saved.provider;
    if (PROVIDERS[used]) s.user.provider = used;
    save(s);
    return s;
  }

  const withLock = fn => (locks?.request ? locks.request('lanelog-auth', fn) : fn());

  async function signInForReview(email, password) {
    const res = await request('/auth/v1/token?grant_type=password', {
      method: 'POST', headers: headers(), body: JSON.stringify({ email: email.trim(), password }),
    });
    if (res.status === 429) throw new AuthError('로그인 시도가 많아요. 잠시 뒤 다시 시도해 주세요.', 'rate-limit');
    if (res.status >= 500) throw new AuthError('로그인 서버에 잠시 문제가 있어요.', 'http');
    if (!res.ok) throw new AuthError('심사용 이메일과 비밀번호를 확인해 주세요.', 'login');
    const body = await res.json();
    if (body.user?.app_metadata?.play_review !== true) {
      throw new AuthError('Play 심사용으로 발급된 계정을 입력해 주세요.', 'review-account');
    }
    const s = toSession(body);
    save(s);
    return s;
  }

  async function refresh(staleToken) {
    const cur = load();
    if (!cur) throw new AuthError('로그인이 필요해요.', 'signed-out');
    // 다른 탭이 이미 새 토큰을 받아 왔으면 그것을 쓴다 (같은 갱신 토큰을 두 번 쓰지 않도록)
    if (cur.access_token !== staleToken && cur.expires_at * 1000 - now() > 60000) return cur;
    const res = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: headers(), body: JSON.stringify({ refresh_token: cur.refresh_token }),
    });
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      clear();
      throw new AuthError('로그인이 만료됐어요. 다시 로그인해 주세요.', 'expired');
    }
    if (!res.ok) throw new AuthError('로그인 서버에 잠시 문제가 있어요.', 'http');
    const s = toSession(await res.json(), cur);
    save(s);
    return s;
  }

  /** 유효한 접근 토큰. 만료가 가까우면 갱신한다. force: 서버가 토큰을 거절했을 때 */
  async function getAccessToken({ force = false } = {}) {
    const cur = load();
    if (!cur) throw new AuthError('로그인이 필요해요.', 'signed-out');
    if (!force && cur.expires_at * 1000 - now() > 60000) return cur.access_token;
    return (await withLock(() => refresh(cur.access_token))).access_token;
  }

  /** 로그인한 사용자로 Auth API를 부른다. 토큰을 거절하면 한 번 갱신해서 다시 시도한다. */
  async function authed(path, opts = {}) {
    let res = await request(path, { ...opts, headers: headers({ Authorization: `Bearer ${await getAccessToken()}` }) });
    if (res.status === 401) res = await request(path, { ...opts, headers: headers({ Authorization: `Bearer ${await getAccessToken({ force: true })}` }) });
    return res;
  }
  const errorCode = async res => { try { const b = await res.json(); return b.error_code || b.code || ''; } catch { return ''; } };

  /** 이 계정에 연결된 로그인 방법: [{ id, provider, email }] */
  async function identities() {
    const res = await authed('/auth/v1/user', { method: 'GET' });
    if (!res.ok) throw new AuthError('연결된 로그인 방법을 불러오지 못했어요.', 'http');
    const u = await res.json();
    return (Array.isArray(u.identities) ? u.identities : [])
      .filter(i => PROVIDERS[i.provider])
      .map(i => ({ id: String(i.identity_id || i.id), provider: i.provider, email: String(i.identity_data?.email || i.email || '') }));
  }

  /** 다른 로그인 방법을 이 계정에 연결하는 화면 주소. 돌아오면 finishLogin으로 마무리한다. */
  async function linkUrl(provider, redirectTo) {
    const challenge = await newChallenge({ provider, link: true });
    const q = new URLSearchParams({ provider, redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: 's256', skip_http_redirect: 'true' });
    const res = await authed(`/auth/v1/user/identities/authorize?${q}`, { method: 'GET' });
    let body = {};
    try { body = await res.json(); } catch { /* 본문 없음 */ }
    if (res.ok && typeof body.url === 'string' && /^https?:\/\//.test(body.url)) return body.url;
    clearFlow();
    const code = body.error_code || body.code || '';
    throw new AuthError(code === 'manual_linking_disabled' ? '계정 연결이 아직 준비되지 않았어요.' : '연결을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'link');
  }

  /** 연결 끊기. 로그인 방법이 하나만 남으면 서버가 거절한다. */
  async function unlink(identityId) {
    const res = await authed(`/auth/v1/user/identities/${encodeURIComponent(identityId)}`, { method: 'DELETE' });
    if (res.ok) return;
    const code = await errorCode(res);
    throw new AuthError(code === 'single_identity_not_deletable' ? '로그인 방법이 하나뿐이라 끊을 수 없어요.' : '연결을 끊지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'unlink');
  }

  async function signOut() {
    let token = null;
    try { token = await getAccessToken(); } catch { /* 이미 만료 */ }
    clear();
    if (token) {
      try { await request('/auth/v1/logout?scope=local', { method: 'POST', headers: headers({ Authorization: `Bearer ${token}` }) }); } catch { /* 오프라인이면 기기에서만 로그아웃 */ }
    }
  }

  return { load, clear, loginUrl, linkUrl, flow, clearFlow, finishLogin, signInForReview, getAccessToken, identities, unlink, signOut };
}
