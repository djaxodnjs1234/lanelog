// 레인로그 로그인: Supabase Auth의 소셜 로그인(카카오·Google)을 PKCE 방식으로 직접 호출한다.
// 비밀번호는 다루지 않는다. 로그인 상태(토큰)는 이 기기의 브라우저 저장소에만 둔다.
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

/** 로그인 후 돌아온 주소에서 결과를 읽는다: { code } 또는 { error } 또는 null */
export function parseRedirect(search, hash = '') {
  const q = new URLSearchParams(search);
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const code = q.get('code');
  const error = q.get('error') || h.get('error');
  if (!code && !error) return null;
  if (error) {
    const desc = q.get('error_description') || h.get('error_description') || '';
    const cancelled = /access_denied|cancel/i.test(`${error} ${desc}`);
    return { error: cancelled ? '로그인을 취소했어요.' : `로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요.${desc ? ` (${desc})` : ''}` };
  }
  return { code };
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

  /** 소셜 로그인 화면 주소. 돌아올 때 확인할 값(code_verifier)은 이 기기에 저장해 둔다. */
  async function loginUrl(provider, redirectTo) {
    if (!PROVIDERS[provider]) throw new AuthError('지원하지 않는 로그인 방식이에요.', 'provider');
    const verifier = b64url(cryptoImpl.getRandomValues(new Uint8Array(48)));
    const digest = await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    storage.setItem(VERIFIER_KEY, JSON.stringify({ verifier, at: now() }));
    const q = new URLSearchParams({ provider, redirect_to: redirectTo, code_challenge: b64url(new Uint8Array(digest)), code_challenge_method: 's256' });
    return `${url}/auth/v1/authorize?${q}`;
  }

  async function finishLogin(code) {
    let saved = null;
    try { saved = JSON.parse(storage.getItem(VERIFIER_KEY) || 'null'); } catch { /* 없음 */ }
    if (!saved?.verifier) throw new AuthError('로그인을 시작한 기기 정보가 없어요. 다시 로그인해 주세요.', 'verifier');
    const res = await request('/auth/v1/token?grant_type=pkce', {
      method: 'POST', headers: headers(), body: JSON.stringify({ auth_code: code, code_verifier: saved.verifier }),
    });
    storage.removeItem(VERIFIER_KEY);
    if (!res.ok) throw new AuthError('로그인하지 못했어요. 다시 시도해 주세요.', 'login');
    const s = toSession(await res.json());
    save(s);
    return s;
  }

  const withLock = fn => (locks?.request ? locks.request('lanelog-auth', fn) : fn());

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

  async function signOut() {
    let token = null;
    try { token = await getAccessToken(); } catch { /* 이미 만료 */ }
    clear();
    if (token) {
      try { await request('/auth/v1/logout?scope=local', { method: 'POST', headers: headers({ Authorization: `Bearer ${token}` }) }); } catch { /* 오프라인이면 기기에서만 로그아웃 */ }
    }
  }

  return { load, clear, loginUrl, finishLogin, getAccessToken, signOut };
}
