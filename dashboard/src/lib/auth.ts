// Registry authentication for the dashboard.
//
// `oab dashboard` opens the page as  /dashboard#token=<token>.  The fragment is
// never sent to any server. We move the token into sessionStorage (per tab,
// gone when the tab closes) and strip it from the address bar.
const STORAGE_KEY = "oab-token";
const WS_BASE_PROTOCOL = "oab.v1";
const WS_TOKEN_PROTOCOL_PREFIX = "oab-token.";

export function initAuth(): void {
  const match = /(?:^#\/?|&)token=([^&]+)/.exec(window.location.hash);
  if (!match) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, decodeURIComponent(match[1]));
  } catch {
    // Storage unavailable: requests will be rejected with 401.
  }
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

export function getToken(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

/** Subprotocols for `new WebSocket(url, protocols)`. The server selects the
 *  base protocol, so the token is never echoed back. */
export function wsProtocols(): string[] {
  const token = getToken();
  return token ? [WS_BASE_PROTOCOL, `${WS_TOKEN_PROTOCOL_PREFIX}${token}`] : [WS_BASE_PROTOCOL];
}
