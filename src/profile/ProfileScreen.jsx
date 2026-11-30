// Профиль: имя и язык речи. Первый вход — обязательный шаг перед разговорами.
// При редактировании — ещё «Выйти» и «Удалить мои данные переводчика».
import { useState } from 'react';
import LangSwitch from '../components/LangSwitch.jsx';
import { supabase, signOut } from '../lib/supabase.js';

export const SPEECH_LANGS = ['ru', 'tr', 'az', 'en'];

function defaultName(user) {
  const m = user?.user_metadata || {};
  return (m.full_name || m.name || (user?.email || '').split('@')[0] || '').slice(0, 40);
}

export default function ProfileScreen({ t, lang, setLang, user, profile, onSaved, onBack, onDeleted }) {
  const [name, setName] = useState(profile?.display_name || defaultName(user));
  const [speech, setSpeech] = useState(profile?.speech_lang || (SPEECH_LANGS.includes(lang) ? lang : 'ru'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e.preventDefault();
    const display_name = name.trim();
    if (!display_name) return;
    setBusy(true);
    setError('');
    const row = { id: user.id, display_name, speech_lang: speech, ui_lang: lang };
    const { data, error } = await supabase.from('tr_profiles').upsert(row).select().single();
    setBusy(false);
    if (error) return setError(t('err_generic'));
    onSaved(data);
  };

  const deleteData = async () => {
    if (!window.confirm(t('deleteMyDataConfirm'))) return;
    setBusy(true);
    const { error } = await supabase.rpc('tr_delete_my_data');
    setBusy(false);
    if (error) return setError(t('err_generic'));
    onDeleted();
  };

  return (
    <main className="screen">
      <header className="topbar">
        {onBack ? <button className="link-btn" onClick={onBack}>← {t('back')}</button> : <span />}
        <LangSwitch lang={lang} onChange={setLang} />
      </header>

      <form className="panel form" onSubmit={save}>
        <h1 className="title">{profile ? t('profile') : t('profileTitle')}</h1>
        {!profile && <p className="muted">{t('profileText')}</p>}

        <label className="field">
          <span>{t('yourName')}</span>
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} required />
        </label>

        <fieldset className="field">
          <legend>{t('speechLang')}</legend>
          <div className="choices">
            {SPEECH_LANGS.map((l) => (
              <button type="button" key={l} className={'choice' + (speech === l ? ' is-active' : '')} onClick={() => setSpeech(l)}>
                {t('lang_' + l)}
              </button>
            ))}
          </div>
        </fieldset>

        {error && <p className="form-error">{error}</p>}
        <button className="btn btn--primary btn--block" disabled={busy || !name.trim()}>
          {busy ? t('loading') : profile ? t('save') : t('continue')}
        </button>
      </form>

      {profile && (
        <section className="account-box">
          <p className="muted small">{user.email}</p>
          <button className="btn btn--block" onClick={signOut}>{t('signOut')}</button>
          <a className="link-btn" href={`${import.meta.env.BASE_URL}privacy.html`} target="_blank" rel="noreferrer">{t('privacy')}</a>
          <button className="link-btn link-btn--danger" onClick={deleteData} disabled={busy}>{t('deleteMyData')}</button>
          <p className="muted small">{t('deleteMyDataHint')}</p>
        </section>
      )}
    </main>
  );
}
