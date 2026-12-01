// Главный экран — быстрый перевод на одном телефоне.
// Выбираете пару языков, нажимаете «Говорю». Телефон слушает оба языка:
// ваша фраза переводится на язык собеседника, его ответ — на ваш.
// 🔊 — произносить перевод вслух (по умолчанию выключено).
import { useEffect, useReducer, useRef, useState } from 'react';
import LangSwitch from '../components/LangSwitch.jsx';
import FeedView from '../components/FeedView.jsx';
import { callFunction } from '../lib/supabase.js';
import { getSetting, setSetting } from '../lib/storage.js';
import { feedReducer, emptyFeed } from '../room/feed.js';
import { quickTargets, swapPair, defaultPair } from './pair.js';
import { SpeakSession } from '../live/session.js';
import { LiveTranslator } from '../live/translator.js';
import { createMic } from '../live/mic.js';
import { createPlayer } from '../live/player.js';
import { SPEECH_LANGS } from '../profile/ProfileScreen.jsx';

function statusText(t, st) {
  if (!st) return '';
  if (st.state === 'connecting') return t('connecting');
  if (st.state === 'live') return t('listening');
  if (st.state === 'stopped') return ['silence', 'quota', 'error', 'mic_denied'].includes(st.reason) ? t('st_' + st.reason) : '';
  return t('st_' + st.state);
}

export default function QuickScreen({ t, lang, setLang, user, profile, onRooms, onJoin, onProfile }) {
  const [pair, setPair] = useState(() => {
    const saved = getSetting('quickPair');
    return Array.isArray(saved) && saved.length === 2 ? saved : defaultPair(profile.speech_lang);
  });
  const [voice, setVoice] = useState(() => getSetting('quickVoice') === true);
  const [speak, setSpeak] = useState(null);
  const [audioInfo, setAudioInfo] = useState(null); // ВРЕМЕННО: проверка озвучки на телефоне
  const [feed, dispatch] = useReducer(
    (s, e) => feedReducer(s, e, { myId: user.id, myLang: pair[0], acceptAnyLang: true }),
    emptyFeed,
  );

  const player = useRef(null);
  if (!player.current) player.current = createPlayer();

  const session = useRef(null);
  if (!session.current) {
    session.current = new SpeakSession({
      me: { id: user.id, display_name: profile.display_name },
      targetLangs: [],
      requestTokens: (langs) => callFunction('live-token', { target_langs: langs }),
      endSessions: (ids) => callFunction('live-end', { session_ids: ids }, { keepalive: true }),
      send: (p) => dispatch({ ...p, at: Date.now() }),
      createTranslator: (o) => new LiveTranslator(o),
      mic: createMic(),
      doc: document,
      shouldMute: () => player.current.isBusy(),
      onAudio: (b64, l) => player.current.play(b64, l),
    });
  }

  useEffect(() => { setSetting('quickPair', pair); }, [pair]);
  useEffect(() => {
    const s = session.current;
    s.onState = (state, reason) => setSpeak({ state, reason });
    return () => { s.onState = () => {}; s.stop('user'); player.current.stop(); };
  }, []);

  const live = speak?.state === 'live' || speak?.state === 'connecting';

  const toggleSpeak = () => {
    const s = session.current;
    if (s.isActive) return s.stop('user');
    s.targetLangs = quickTargets(pair);
    s.start();
  };

  const toggleVoice = () => {
    const on = !voice;
    player.current.setEnabled(on); // по нажатию — так iPhone разрешает звук
    setVoice(on);
    setSetting('quickVoice', on);
  };
  useEffect(() => { if (voice) player.current.setEnabled(true); }, []);
  // ВРЕМЕННО: раз в секунду показываем, сколько кусков голоса пришло и в каком состоянии звук.
  useEffect(() => {
    const id = setInterval(() => setAudioInfo(player.current.stats()), 1000);
    return () => clearInterval(id);
  }, []);

  const setLangAt = (i, l) => setPair((p) => { const n = [...p]; n[i] = l; return n; });
  const other = (l) => (l === pair[0] ? pair[1] : pair[0]);
  const labelFor = (c) => (c.lang ? `${other(c.lang).toUpperCase()} → ${c.lang.toUpperCase()}` : '');

  return (
    <main className="quick">
      <header className="topbar">
        <button className="link-btn" onClick={onProfile}>{profile.display_name}</button>
        <LangSwitch lang={lang} onChange={setLang} />
      </header>

      <div className="pair">
        <label className="pair__side">
          <span>{t('iSpeak')}</span>
          <select value={pair[0]} onChange={(e) => setLangAt(0, e.target.value)} disabled={live}>
            {SPEECH_LANGS.map((l) => <option key={l} value={l}>{t('lang_' + l)}</option>)}
          </select>
        </label>
        <button className="pair__swap" onClick={() => setPair(swapPair)} disabled={live} aria-label={t('swapLangs')}>⇄</button>
        <label className="pair__side">
          <span>{t('theySpeak')}</span>
          <select value={pair[1]} onChange={(e) => setLangAt(1, e.target.value)} disabled={live}>
            {SPEECH_LANGS.map((l) => <option key={l} value={l}>{t('lang_' + l)}</option>)}
          </select>
        </label>
      </div>

      <FeedView t={t} cards={feed.cards} labelFor={labelFor} emptyText={t('quickEmpty')} />

      <footer className="speakbar">
        <p className="speakbar__status">{statusText(t, speak)}</p>
        <div className="speakbar__row">
          <button className={'voice' + (voice ? ' voice--on' : '')} onClick={toggleVoice}>
            {voice ? t('voiceOn') : t('voiceOff')}
          </button>
        </div>
        {audioInfo && (
          <p className="muted small">
            голос: {audioInfo.chunks} сыграно · {audioInfo.late} опоздало · {audioInfo.skipped} пропущено ·{' '}
            {Object.entries(audioInfo.byLang).map(([l, n]) => `${l}:${n}`).join(' ') || '—'} · {audioInfo.state} {audioInfo.rate}
          </p>
        )}
        <button className={'speak' + (live ? ' speak--on' : '')} onClick={toggleSpeak} disabled={speak?.state === 'connecting'}>
          {live ? '■ ' + t('stopSpeaking') : '🎙 ' + t('speak')}
        </button>
        <div className="speakbar__links">
          <button className="link-btn" onClick={onRooms}>{t('multiPhone')}</button>
          <button className="link-btn" onClick={onJoin}>{t('joinConversation')}</button>
        </div>
      </footer>
    </main>
  );
}
