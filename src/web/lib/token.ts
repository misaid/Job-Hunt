function getToken(): string | null {
  try {
    const stored = sessionStorage.getItem('lmcp_dashboard_token');
    if (stored) return stored;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('t');
    if (t) {
      sessionStorage.setItem('lmcp_dashboard_token', t);
      return t;
    }
  } catch {
    // ignore sessionStorage errors
  }
  return null;
}

export function withToken(url: string): string {
  const t = getToken();
  if (!t) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}t=${t}`;
}
