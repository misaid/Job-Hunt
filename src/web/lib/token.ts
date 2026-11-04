const KEY = 'lmcp_dashboard_token';

/**
 * The dashboard token arrives once, in the bookmarked URL (`?t=`). It is kept for this tab and sent as
 * a header on every request, so it never rides in an API URL; the address bar is cleaned so a
 * screenshot, a history entry or a shared link does not carry it either. The server also sets a cookie
 * when the page loads, which is what image requests use.
 */
function getToken(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('t');
    if (fromUrl) {
      sessionStorage.setItem(KEY, fromUrl);
      params.delete('t');
      const query = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${query === '' ? '' : `?${query}`}${window.location.hash}`);
      return fromUrl;
    }
    return sessionStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

/** Headers that authenticate an API call. Empty when there is no token (the cookie may still do it). */
export function authHeaders(): Record<string, string> {
  const token = getToken();
  return token === null ? {} : { 'x-dashboard-token': token };
}
