// Экран разговора: кто в комнате, лента перевода и большая кнопка «Говорю».
// Слушателю ничего нажимать не нужно — перевод появляется сам, экран не гаснет.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { supabase, callFunction, rpcErrorKey } from '../lib/supabase.js';
import { feedReducer, emptyFeed } from './feed.js';
import FeedView from '../components/FeedView.jsx';
import { targetLangs } from './targets.js';
import { useRoomChannel } from './useRoomChannel.js';
import QrPanel from './QrPanel.jsx';
import { SpeakSession } from '../live/session.js';
import { LiveTranslator } from '../live/translator.js';
import { createMic } from '../live/mic.js';

// Состояние кнопки → подпись под ней
function statusText(t, st) {
  if (!st) return '';
  if (st.state === 'connecting') return t('connecting');
  if (st.state === 'live') return t('listening');
  if (st.state === 'stopped') return ['silence', 'quota', 'error', 'mic_denied'].includes(st.reason) ? t('st_' + st.reason) : '';
  return t('st_' + st.state);
}

export default function RoomScreen({ t, user, profile, roomId, onExit }) {
  const me = useMemo(
    () => ({ id: user.id, display_name: profile.display_name, speech_lang: profile.speech_lang }),
    [user.id, profile.display_name, profile.speech_lang],
  );
  const [room, setRoom] = useState(null);
  const [ended, setEnded] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [speak, setSpeak] = useState(null); // { state, reason }
  const ctx = useRef({ myId: me.id, myLang: me.speech_lang });
  ctx.current = { myId: me.id, myLang: me.speech_lang };
  const [feed, dispatch] = useReducer((s, e) => feedReducer(s, e, ctx.current), emptyFeed);

  const { members, ready, send } = useRoomChannel(roomId, me, {
    onText: dispatch,
    onEnded: () => setEnded(true),
  });

  // Данные комнаты (токен для QR, кто создатель)
  useEffect(() => {
    supabase.from('tr_rooms').select('id, created_by, join_token, join_code, expires_at, closed_at').eq('id', roomId).maybeSingle()
      .then(({ data }) => {
        setRoom(data);
        if (!data || data.closed_at || new Date(data.expires_at) <= new Date()) setEnded(true);
      });
  }, [roomId]);

  // Сессия «Говорю» — одна на экран
  const sessionRef = useRef(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  if (!sessionRef.current) {
    sessionRef.current = new SpeakSession({
      me,
      targetLangs: [],
      requestTokens: (langs) => callFunction('live-token', { room_id: roomId, target_langs: langs }),
      endSessions: (ids) => callFunction('live-end', { session_ids: ids }, { keepalive: true }),
      send: (p) => sendRef.current('tr', p),
      createTranslator: (o) => new LiveTranslator(o),
      mic: createMic(),
      doc: document,
    });
  }
  useEffect(() => {
    const s = sessionRef.current;
    s.onState = (state, reason) => {
      setSpeak({ state, reason });
      if (state === 'room_closed') setEnded(true);
    };
    return () => { s.onState = () => {}; s.stop('user'); };
  }, []);

  // Экран не гаснет, пока открыт разговор
  useEffect(() => {
    let lock = null;
    const take = async () => {
      try { if (navigator.wakeLock && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen'); } catch { /* нет поддержки */ }
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => { document.removeEventListener('visibilitychange', take); lock?.release().catch(() => {}); };
  }, []);

  const others = members.filter((m) => m.id !== me.id);
  const live = speak?.state === 'live' || speak?.state === 'connecting';

  const toggleSpeak = () => {
    const s = sessionRef.current;
    if (s.isActive) return s.stop('user');
    s.targetLangs = targetLangs(me.speech_lang, others);
    s.start();
  };

  const closeRoom = async () => {
    if (!window.confirm(t('closeConfirm'))) return;
    await sessionRef.current.stop('user');
    send('ended', {});
    const { error } = await supabase.rpc('tr_close_room', { p_room: roomId });
    if (error) return window.alert(t(rpcErrorKey(error)));
    onExit();
  };

  const isCreator = room?.created_by === me.id;

  return (
    <main className="room">
      <header className="room__top">
        <button className="link-btn" onClick={onExit}>← {t('toList')}</button>
        {!ended && room && <button className="btn btn--small" onClick={() => setShowQr(true)}>{t('invite')}</button>}
      </header>

      <div className="people" aria-label={t('people')}>
        {members.map((m) => (
          <span key={m.id} className={'chip' + (m.id === me.id ? ' chip--me' : '')}>
            {m.name}{m.id === me.id ? ` (${t('you')})` : ''} · {m.speech_lang?.toUpperCase()}
          </span>
        ))}
        {!ready && !ended && <span className="muted small">{t('loading')}</span>}
      </div>

      <FeedView
        t={t}
        cards={feed.cards}
        labelFor={(c) => (c.mine ? t('you') : c.name)}
        emptyText={t('feedEmpty')}
      />

      <footer className="speakbar">
        {ended ? (
          <p className="speakbar__status">{t('roomEnded')}</p>
        ) : (
          <>
            <p className="speakbar__status">{statusText(t, speak)}</p>
            <button
              className={'speak' + (live ? ' speak--on' : '')}
              onClick={toggleSpeak}
              disabled={!ready || speak?.state === 'connecting'}
            >
              {live ? '■ ' + t('stopSpeaking') : '🎙 ' + t('speak')}
            </button>
            {isCreator && <button className="link-btn link-btn--danger small" onClick={closeRoom}>{t('closeRoom')}</button>}
          </>
        )}
      </footer>

      {showQr && room && <QrPanel t={t} token={room.join_token} code={room.join_code} onClose={() => setShowQr(false)} />}
    </main>
  );
}
