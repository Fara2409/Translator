// «Войти в разговор»: 6 цифр (для тех, кто далеко) или QR камерой (для тех, кто рядом).
import { useState } from 'react';
import QrScanner from './QrScanner.jsx';
import { parseJoinInput } from './parse.js';
import { supabase, rpcErrorKey } from '../lib/supabase.js';

export default function JoinScreen({ t, onJoined, onBack }) {
  const [code, setCode] = useState('');
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const join = async (input) => {
    const parsed = parseJoinInput(input);
    if (!parsed) return setError(t(scan ? 'err_bad_qr' : 'err_bad_code'));
    setBusy(true);
    setError('');
    const { data, error } = parsed.code
      ? await supabase.rpc('tr_join_room_by_code', { p_code: parsed.code })
      : await supabase.rpc('tr_join_room', { p_token: parsed.token });
    setBusy(false);
    if (error) { setScan(false); return setError(t(rpcErrorKey(error))); }
    if (!data) { setScan(false); return setError(t('err_bad_code')); }
    onJoined(data);
  };

  const onCode = (v) => {
    const digits = v.replace(/\D/g, '').slice(0, 6);
    setCode(digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits);
    setError('');
  };

  return (
    <main className="screen">
      <header className="topbar">
        <button className="link-btn" onClick={onBack}>← {t('back')}</button>
      </header>

      <section className="panel form">
        <h1 className="title">{t('joinConversation')}</h1>

        <form className="form" onSubmit={(e) => { e.preventDefault(); join(code); }}>
          <label className="field">
            <span>{t('joinCodeLabel')}</span>
            <input
              className="code-input" inputMode="numeric" autoComplete="one-time-code"
              placeholder="123 456" value={code} onChange={(e) => onCode(e.target.value)}
            />
          </label>
          <button className="btn btn--primary btn--block" disabled={busy || code.replace(/\D/g, '').length !== 6}>
            {busy ? t('loading') : t('joinBtn')}
          </button>
        </form>

        <div className="divider">{t('joinOr')}</div>

        {scan ? (
          <>
            <QrScanner t={t} onResult={join} />
            <button className="btn btn--block" onClick={() => setScan(false)}>{t('stopScan')}</button>
          </>
        ) : (
          <button className="btn btn--block" onClick={() => { setError(''); setScan(true); }}>{t('scanQr')}</button>
        )}

        {error && <p className="form-error">{error}</p>}
      </section>
    </main>
  );
}
