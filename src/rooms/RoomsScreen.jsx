// Главный экран: «Начать разговор» и список открытых разговоров.
// Войти в чужой разговор — по QR-коду (камера телефона откроет ссылку ?join=...).
import { useEffect, useState } from 'react';
import LangSwitch from '../components/LangSwitch.jsx';
import { supabase, rpcErrorKey } from '../lib/supabase.js';

export default function RoomsScreen({ t, lang, setLang, profile, notice, onOpen, onJoin, onBack }) {
  const [rooms, setRooms] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice || '');

  useEffect(() => {
    let alive = true;
    supabase
      .from('tr_rooms')
      .select('id, created_by, expires_at, created_at')
      .is('closed_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .then(({ data }) => { if (alive) setRooms(data || []); });
    return () => { alive = false; };
  }, []);

  const create = async () => {
    setBusy(true);
    setError('');
    const { data, error } = await supabase.rpc('tr_create_room');
    setBusy(false);
    if (error) return setError(t(rpcErrorKey(error)));
    onOpen(data[0].room_id);
  };

  const time = (iso) => new Date(iso).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });

  return (
    <main className="screen">
      <header className="topbar">
        <button className="link-btn" onClick={onBack}>← {t('quickTitle')}</button>
        <LangSwitch lang={lang} onChange={setLang} />
      </header>

      <section className="hero">
        <img className="hero__logo" src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" />
        <h1>{t('multiPhone')}</h1>
        <p className="muted">{t('tagline')}</p>
        <button className="btn btn--primary btn--block btn--big" onClick={create} disabled={busy}>
          {busy ? t('loading') : t('newConversation')}
        </button>
        <button className="btn btn--block" onClick={onJoin}>{t('joinConversation')}</button>
        {error && <p className="form-error">{error}</p>}
      </section>

      <section className="panel">
        <h2 className="subtitle">{t('myConversations')}</h2>
        {rooms === null && <p className="muted">{t('loading')}</p>}
        {rooms?.length === 0 && <p className="muted">{t('noConversations')}</p>}
        {rooms?.map((r) => (
          <button key={r.id} className="row" onClick={() => onOpen(r.id)}>
            <span>{t('conversation')} · {time(r.created_at)}</span>
            <span className="muted small">{t('until', { time: time(r.expires_at) })} →</span>
          </button>
        ))}
      </section>
    </main>
  );
}
