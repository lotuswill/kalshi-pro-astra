import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { test, expect, vi } from 'vitest';
import { ComboDashboard } from '../../src/ComboDashboard.jsx';
import { ToolNavigation } from '../../src/ToolNavigation.jsx';

test('terminal keeps Key Vault visible and secondary tools reachable through a selector', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const app = createRoot(host), select = vi.fn();
  try {
    const items = ['combos', 'positions', 'vault', 'odds', 'settings', 'trade'].map(id => ({ id }));
    await act(async () => app.render(<ToolNavigation items={items} active="vault" onSelect={select} />));
    expect([...host.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Combos', 'Positions', 'Key Vault']);
    expect(host.querySelector('[aria-current="page"]').textContent).toBe('Key Vault');
    await act(async () => host.querySelector('[aria-current="page"]').click());
    expect(select).toHaveBeenLastCalledWith('vault');
    const selector = host.querySelector('select');
    for (const value of ['odds', 'settings', 'trade']) {
      expect([...selector.options].some(option => option.value === value)).toBe(true);
      await act(async () => { selector.value = value; selector.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(select).toHaveBeenLastCalledWith(value);
    }
  } finally { await act(async () => app.unmount()); host.remove(); }
});

test('combo workspace starts focused, preserves research across account views, and opens other tools only on demand', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const fetcher = vi.fn(() => { throw new Error('No network request expected'); });
  vi.stubGlobal('fetch', fetcher);
  const connection = vi.fn(() => <div>Connection panel</div>);
  const positions = vi.fn(() => <div>Positions panel</div>);
  const otherTools = vi.fn(() => <div>Other tools panel</div>);
  const host = document.createElement('div'); document.body.append(host);
  const app = createRoot(host);
  try {
    await act(async () => app.render(<ComboDashboard profile="focus-test" apiBase="/kalshi/trade-api/v2" authFetch={vi.fn()} connected={false} onLock={vi.fn()} connection={connection} positions={positions} otherTools={otherTools} />));
    const shadow = host.querySelector('[aria-label="Astra combo scanner and hedge optimizer"]').shadowRoot;
    expect(otherTools).not.toHaveBeenCalled(); expect(connection).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-current="page"]').textContent).toBe('Combos');
    expect(shadow.querySelector('.sidebar')).toBeNull();
    expect(shadow.querySelector('[data-disclosure="filters"]').open).toBe(false);
    await act(async () => shadow.querySelector('[data-action="sample"]').click());
    expect(shadow.querySelectorAll('tbody tr')).toHaveLength(6);
    const filters = shadow.querySelector('[data-disclosure="filters"]'); filters.open = true;
    const sort = shadow.querySelector('[data-filter="sort"]'); sort.value = 'openInterest';
    await act(async () => sort.dispatchEvent(new Event('change', { bubbles: true })));
    expect(shadow.querySelector('[data-disclosure="filters"]').open).toBe(true);
    const click = async label => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === label).click());
    await click('Key Vault');
    expect(host.querySelector('[aria-label="Combo workspace"]').hidden).toBe(true);
    expect(connection).toHaveBeenCalled(); expect(otherTools).not.toHaveBeenCalled();
    await click('Combos');
    expect(shadow.querySelectorAll('tbody tr')).toHaveLength(6);
    expect(shadow.querySelector('[data-filter="sort"]').value).toBe('openInterest');
    expect(shadow.querySelector('[data-disclosure="filters"]').open).toBe(true);
    await act(async () => shadow.querySelector('button[data-market="kalshi:DEMO-ABCD"]').click());
    await act(async () => shadow.querySelector('[data-page="paper"]').click());
    // Automatic paper needs Web Locks, but enabling itself makes no network call.
    await act(async () => shadow.querySelector('[data-action="auto"]').click());
    expect(shadow.textContent).toContain('AUTO PAPER ACTIVE');
    await click('Live positions'); await click('Combos');
    expect(shadow.textContent).not.toContain('AUTO PAPER ACTIVE');
    expect(shadow.querySelector('[data-action="auto"]').textContent).toBe('Enable automatic paper');
    await click('Other tools'); expect(otherTools).toHaveBeenCalledTimes(1);
    await click('Key Vault'); expect(host.querySelector('[aria-label="Key Vault settings"]')).not.toBeNull();
    await click('Other tools');
    await click('Back to combos'); expect(shadow.querySelector('[data-page="paper"]').getAttribute('aria-current')).toBe('page');
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    await act(async () => app.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals();
  }
});

test('saved keys survive a vault reload, and an order-read failure cannot hide holdings', async () => {
  const { generateKeyPairSync, webcrypto } = await import('node:crypto');
  const { default: App } = await import('../../src/App.jsx');
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('crypto', webcrypto);
  const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
  const fetcher = vi.fn(async (url, init) => {
    if (url.includes('/markets?')) return Response.json({ markets: [] });
    if (init.headers['KALSHI-ACCESS-KEY'] !== 'fixture-id') return new Response('', { status: 401 });
    if (url.includes('/orders?')) return Response.json({ error: { code: 'forbidden' } }, { status: 403 });
    if (url.includes('/balance')) return Response.json({ balance: 100 });
    return Response.json({ market_positions: [{ ticker: 'DEMO-HOLDING', position_fp: '3.00' }] });
  });
  vi.stubGlobal('fetch', fetcher);
  const host = document.createElement('div'); document.body.append(host);
  const app = createRoot(host);
  const btn = name => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === name);
  const click = async el => act(async () => el.click());
  const input = async (el, value) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const until = async ready => {
    for (let i = 0; i < 100 && !ready(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 15)));
    expect(!!ready()).toBe(true);
  };
  try {
    await act(async () => app.render(<App />));
    for (const field of host.querySelectorAll('input[type=password]')) await input(field, 'fixture-password');
    await click(btn('CREATE VAULT'));
    await until(() => btn('Key Vault'));
    await click(btn('Key Vault'));
    expect(btn('Test connection').disabled).toBe(true);
    await input(host.querySelector('input[placeholder^="e.g. eea"]'), 'fixture-id');
    await input(host.querySelector('textarea'), pem);
    const saves = [...host.querySelectorAll('button')].filter(b => b.textContent === 'SAVE');
    await click(saves[0]); await until(() => !saves[1].disabled);
    expect(btn('Test connection').disabled).toBe(true);
    await click(saves[1]); await until(() => !btn('Test connection').disabled);
    expect(fetcher).not.toHaveBeenCalled();
    await click(btn('🔒 LOCK'));
    await input(host.querySelector('input[type=password]'), 'fixture-password');
    await click(btn('UNLOCK')); await until(() => btn('Key Vault'));
    await click(btn('Key Vault')); await click(btn('Test connection'));
    await until(() => host.textContent.includes('Partial access'));
    expect(host.textContent).toContain('Positions: OK');
    expect(host.textContent).not.toContain('DEMO-HOLDING');
    await click(btn('Live positions'));
    await until(() => host.textContent.includes('DEMO-HOLDING'));
    expect(host.textContent).toContain('Resting orders: HTTP 403');
    expect(host.textContent).not.toContain('No resting orders');
    expect(fetcher.mock.calls.every(([, opts]) => !opts.method || opts.method === 'GET')).toBe(true);
  } finally {
    await act(async () => app.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals();
  }
});
