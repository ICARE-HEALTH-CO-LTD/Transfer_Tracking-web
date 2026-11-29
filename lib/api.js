// Centralized HTTP client for Transfer Tracking web app (Task 8).
// Every fetch() in web/ goes through this module. No external URLs or CDNs.

export const SUPABASE_URL_PLACEHOLDER = '__SUPABASE_URL__';
const DEFAULT_SUPABASE_URL = 'https://zuyqwkjvjuwykrdhzhwq.supabase.co';
const SESSION_KEY = 'tt-staff-session-v1';
const DRIVER_TOKEN_KEY = 'tt-driver-token-v1';
const DEVICE_ID_KEY = 'tt-device-id-v1';

export function getSupabaseUrl() {
  if (typeof window !== 'undefined' && window.TT_SUPABASE_URL) {
    return window.TT_SUPABASE_URL;
  }
  const raw = SUPABASE_URL_PLACEHOLDER;
  return raw.startsWith('__') ? DEFAULT_SUPABASE_URL : raw;
}

export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id =
        'dev-' +
        (typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'dev-browser';
  }
}

export function getSavedStaffSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data.expiresAt && Date.now() >= data.expiresAt) {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function saveStaffSession(sessObj) {
  try {
    const raw = JSON.stringify(sessObj);
    sessionStorage.setItem(SESSION_KEY, raw);
    localStorage.setItem(SESSION_KEY, raw);
  } catch {
    // storage unavailable
  }
}

export function getSavedDriverAuth() {
  try {
    const raw = localStorage.getItem(DRIVER_TOKEN_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveDriverAuth(authObj) {
  try {
    if (!authObj) localStorage.removeItem(DRIVER_TOKEN_KEY);
    else localStorage.setItem(DRIVER_TOKEN_KEY, JSON.stringify(authObj));
  } catch {
    // storage unavailable
  }
}

export const NETWORK_ERROR_TH = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสัญญาณเน็ตแล้วลองใหม่';

async function postJson(endpointPath, payload, extraHeaders = {}) {
  if (typeof window !== 'undefined' && typeof window.__TT_MOCK_HANDLER__ === 'function') {
    return await window.__TT_MOCK_HANDLER__(endpointPath, payload, extraHeaders);
  }
  const base = getSupabaseUrl().replace(/\/+$/, '');
  let res;
  try {
    // Project lives in ap-southeast-1, the same region the edge picks for Thai users.
    res = await fetch(`${base}/functions/v1/${endpointPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // status 0 = never reached the server; queue.flush keeps the item for retry
    return { ok: false, status: 0, body: { error: NETWORK_ERROR_TH } };
  }
  let body = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  return { ok: res.ok, status: res.status, body };
}

export async function exchangeStaffLink(linkToken) {
  const res = await postJson('tt-session', { link: linkToken });
  if (res.ok && res.body?.session) {
    saveStaffSession(res.body);
  }
  return res;
}

// Session codes from tt-api 401s: the stored session is useless, drop it so a reload
// shows "open from Job Tracker" instead of retrying a dead token.
const DEAD_SESSION_CODES = new Set(['expired', 'malformed', 'bad_signature']);

export async function staffApi(action, params = {}) {
  const saved = getSavedStaffSession();
  const headers = saved?.session ? { 'x-tt-session': saved.session } : {};
  const res = await postJson(
    'tt-api',
    {
      action,
      device_id: getDeviceId(),
      ...params,
    },
    headers,
  );
  if (res.status === 401 && DEAD_SESSION_CODES.has(res.body?.code)) {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // storage unavailable
    }
  }
  return res;
}

export async function driverApi(action, params = {}) {
  const saved = getSavedDriverAuth();
  const headers = saved?.token ? { 'x-tt-driver-token': saved.token } : {};
  return await postJson(
    'tt-driver',
    {
      action,
      device_id: getDeviceId(),
      ...params,
    },
    headers,
  );
}
