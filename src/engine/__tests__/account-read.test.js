import { test, expect, vi } from 'vitest';
import { generateKeyPairSync, verify } from 'node:crypto';
import { checkAccount, isAccountRead, readAccount } from '../account-read.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const id = 'test-only-id';
const path = '/portfolio/positions?count_filter=position&limit=1';

test('connection check verifies all three GET signatures without exposing portfolio data', async () => {
  const fetcher = vi.fn(async (url, init) => {
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe('error');
    const h = init.headers;
    expect(h['KALSHI-ACCESS-KEY']).toBe(id);
    const message = h['KALSHI-ACCESS-TIMESTAMP'] + 'GET' + url.split('?')[0].slice('/kalshi'.length);
    expect(verify(null, Buffer.from(message), publicKey, Buffer.from(h['KALSHI-ACCESS-SIGNATURE'], 'base64'))).toBe(true);
    if (url.includes('/balance')) return Response.json({ balance: 123456 });
    if (url.includes('/positions')) return Response.json({ market_positions: [] });
    return Response.json({ error: { code: 'permission_denied', message: 'private detail' } }, { status: 403 });
  });
  const result = await checkAccount(id, pem, fetcher);
  expect(result.map(r => r.ok)).toEqual([true, true, false]);
  expect(result[2].message).toContain('HTTP 403');
  expect(JSON.stringify(result)).not.toMatch(/private detail|123456|test-only-id/);
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test('bad keys fail locally and no HTML response is mistaken for a linked account', async () => {
  const fetcher = vi.fn(async () => new Response('<html>not an API</html>'));
  await expect(readAccount(path, 'Key ID: abc', pem, fetcher)).rejects.toThrow(/only the ID/);
  await expect(readAccount(path, id, 'invalid', fetcher)).rejects.toThrow(/Unrecognized/);
  expect(fetcher).not.toHaveBeenCalled();
  await expect(readAccount(path, id, pem, fetcher)).rejects.toThrow(/Unexpected positions response/);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('only exact portfolio GETs may fall back; no retry on auth, permissions or rate limits', async () => {
  expect(isAccountRead(path, 'GET')).toBe(true);
  expect(isAccountRead('/portfolio/orders', 'POST')).toBe(false);
  expect(isAccountRead('/portfolio/orders/id', 'DELETE')).toBe(false);
  expect(isAccountRead('/portfolio/fills', 'GET')).toBe(false);
  for (const status of [401, 403, 429]) {
    const fetcher = vi.fn(async () => Response.json({ error: { code: 'token_authentication_failure' } }, {
      status, headers: { date: new Date(Date.now() - 90000).toUTCString() },
    }));
    await expect(readAccount(path, id, pem, fetcher)).rejects.toThrow(status === 401 ? /401.*clock/ : new RegExp('HTTP ' + status));
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 502 }))
    .mockResolvedValueOnce(Response.json({ market_positions: [] }));
  expect(await readAccount(path, id, pem, fetcher)).toEqual({ market_positions: [] });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/kalshi/trade-api/v2' + path, '/kalshi-alt/trade-api/v2' + path]);
});
