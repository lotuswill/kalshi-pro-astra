import { useEffect, useRef, useState } from 'react';
import { checkAccount } from './engine/account-read.js';

export function AccountCheck({ savedId, savedPem, dirty }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);
  useEffect(() => {
    setResult(null);
    setBusy(false);
    return () => { run.current++; };
  }, [savedId, savedPem, dirty]);

  const ready = !!savedId && !!savedPem && !dirty;
  const check = async () => {
    if (!ready || busy) return;
    const token = ++run.current;
    setBusy(true);
    setResult(null);
    const next = await checkAccount(savedId, savedPem);
    if (token !== run.current) return;
    setResult(next);
    setBusy(false);
  };
  return <section className="account-check" aria-label="Kalshi account check">
    <div><strong>Kalshi · Production</strong>
      <button type="button" onClick={check} disabled={!ready || busy}>{busy ? 'Checking…' : 'Test connection'}</button>
    </div>
    <p>{dirty ? 'Save your changes before testing the saved keys.' : !ready
      ? 'Save both the API Key ID and private key below. Use credentials from the same production key.'
      : 'Read-only check using your saved keys. No balances, holdings or orders are shown here.'}</p>
    <div role="status" aria-live="polite">
      {result && <><strong>{result.every(row => row.ok) ? 'Connected to Kalshi' : result.some(row => row.ok) ? 'Partial access' : 'Connection failed'}</strong>
        {result.map(row => <p key={row.label} className={row.ok ? 'ok' : 'failed'}>{row.label}: {row.message}</p>)}</>}
    </div>
  </section>;
}
