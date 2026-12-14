import { kalshiAuthHeaders } from './kalshi-auth.js';
import { BALANCE_PATH, POSITIONS_PATH, ORDERS_LIST_PATH } from './portfolio.js';

const sections = new Map([[BALANCE_PATH, 'Balance'], [POSITIONS_PATH, 'Positions'], [ORDERS_LIST_PATH, 'Resting orders']]);
export const isAccountRead = (path, method) => method === 'GET' && sections.has(path.split('?')[0]);

function validResult(path, data) {
  if (!data || data.error) return false;
  if (path === POSITIONS_PATH) return Array.isArray(data.market_positions);
  if (path === ORDERS_LIST_PATH) return Array.isArray(data.orders);
  return [data.balance, data.balance_dollars].some(n =>
    (typeof n === 'number' || (typeof n === 'string' && n.trim())) && Number.isFinite(Number(n)));
}

function failure(response, data, started) {
  const status = response.status;
  const code = data?.error?.code ?? data?.code;
  const detail = typeof code === 'string' && /^[a-z][a-z0-9_]{1,63}$/i.test(code) ? ' (' + code + ')' : '';
  const date = Date.parse(response.headers.get('date'));
  const skew = Math.round((date - (started + Date.now()) / 2) / 1000);
  const clock = Math.abs(skew) > 5 ? ' Response clock differs by about ' + Math.abs(skew) + 's. Sync your computer clock.' : '';
  let hint = 'Check the connection and retry.';
  if (status === 401) hint = 'Authentication rejected. Check that the saved Key ID and private key belong to the same active production key. Demo credentials cannot access production.' + clock;
  if (status === 403) hint = 'Access denied. Check account access, read permissions and any IP restrictions.';
  if (status === 429) hint = 'Rate limited. Wait before refreshing.';
  if (status === 404 || (status === 200 && !data)) hint = 'Unexpected proxy route. Restart the local app with npm run dev.';
  if (status >= 500) hint = 'Proxy or Kalshi unavailable. Run npm run diagnose:kalshi.';
  return new Error('HTTP ' + status + detail + '. ' + hint);
}

// Only these three portfolio reads may use the alternate production host.
// Re-sign each attempt. Never retry rejected credentials, rate limits or writes.
export async function readAccount(path, id, pem, fetcher = globalThis.fetch) {
  const endpoint = path.split('?')[0];
  if (!sections.has(endpoint)) throw new Error('Unsupported portfolio read.');
  const keyId = id?.trim();
  if (!keyId || !pem?.trim()) throw new Error('Save both the Kalshi API Key ID and private key in Key Vault.');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(keyId)) throw new Error('Check the API Key ID in Key Vault. Enter only the ID, without labels, quotes or PEM text.');
  const failures = [];
  for (const prefix of ['/kalshi', '/kalshi-alt']) {
    const route = prefix === '/kalshi' ? 'Primary' : 'Alternate';
    const started = Date.now();
    const headers = await kalshiAuthHeaders(keyId, pem, 'GET', '/trade-api/v2' + path);
    let response, raw;
    try {
      response = await fetcher(prefix + '/trade-api/v2' + path, {
        method: 'GET', headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
      });
      raw = await response.text();
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'request timed out' : 'network or local proxy failure';
      if (response && response.status >= 400 && response.status < 500) throw failure(response, null, started);
      failures.push(route + ': ' + reason);
      continue;
    }
    let data;
    try { data = JSON.parse(raw); } catch { /* Never display raw proxy pages or account data. */ }
    if (!response.ok) {
      const error = failure(response, data, started);
      if (![502, 503, 504].includes(response.status)) throw error;
      failures.push(route + ': ' + error.message);
      continue;
    }
    if (!validResult(endpoint, data)) throw new Error('Unexpected ' + sections.get(endpoint).toLowerCase() + ' response (HTTP ' + response.status + '). Check the local proxy and restart npm run dev.');
    return data;
  }
  throw new Error(failures.join(' · '));
}

export async function checkAccount(id, pem, fetcher) {
  const checks = [BALANCE_PATH, POSITIONS_PATH + '?count_filter=position&limit=1', ORDERS_LIST_PATH + '?status=resting&limit=1'];
  return Promise.all(checks.map(async path => {
    const label = sections.get(path.split('?')[0]);
    try {
      await readAccount(path, id, pem, fetcher);
      return { label, ok: true, message: 'OK' };
    } catch (error) {
      return { label, ok: false, message: error.message };
    }
  }));
}
