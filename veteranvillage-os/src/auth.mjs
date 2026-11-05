// Delegates identity verification to Supabase Auth; never trusts decoded claims alone.
export async function authenticate({ token, supabaseUrl, publicKey, requireMfa = false, fetchImpl = fetch }) {
  const url = new URL(supabaseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error('HTTPS Supabase origin required');
  if (typeof token !== 'string' || token.length > 16384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw Error('Bearer token required');
  const response = await fetchImpl(new URL('/auth/v1/user',url), { headers: { apikey: publicKey, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw Error('Authentication rejected');
  const user = await response.json();
  const claims = JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
  // Successful Auth verification binds the exact token; decode only afterwards.
  if (!user.id || claims.sub !== user.id || claims.role !== 'authenticated' || !Number.isFinite(claims.exp) || claims.exp <= Date.now()/1000 || claims.iss !== new URL('/auth/v1',url).href) throw Error('Invalid verified session');
  if (requireMfa && claims.aal !== 'aal2') throw Error('Staff MFA required');
  return Object.freeze({ userId: user.id, aal: claims.aal, expiresAt: claims.exp });
}
