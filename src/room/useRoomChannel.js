// Канал разговора room:<id> (Supabase Realtime, приватный).
// Broadcast 'tr'   — кусочки оригинала и перевода (в базу не пишутся).
// Broadcast 'ended' — создатель завершил разговор.
// Presence         — кто сейчас в разговоре и на каком языке говорит.
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';

export function useRoomChannel(roomId, me, { onText, onEnded }) {
  const [members, setMembers] = useState([]);
  const [ready, setReady] = useState(false);
  const chRef = useRef(null);
  const handlers = useRef({ onText, onEnded });
  handlers.current = { onText, onEnded };

  useEffect(() => {
    let ch = null;
    let cancelled = false;

    (async () => {
      await supabase.realtime.setAuth(); // приватный канал: передаём вход пользователя
      if (cancelled) return;
      ch = supabase.channel(`room:${roomId}`, {
        config: { private: true, broadcast: { self: true }, presence: { key: me.id } },
      });
      ch.on('broadcast', { event: 'tr' }, ({ payload }) => handlers.current.onText({ ...payload, at: Date.now() }))
        .on('broadcast', { event: 'ended' }, () => handlers.current.onEnded())
        .on('presence', { event: 'sync' }, () => {
          const state = ch.presenceState();
          setMembers(Object.entries(state).map(([id, metas]) => ({ id, ...metas[0] })));
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            await ch.track({ name: me.display_name, speech_lang: me.speech_lang });
            setReady(true);
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            setReady(false);
          }
        });
      chRef.current = ch;
    })();

    return () => {
      cancelled = true;
      setReady(false);
      if (ch) supabase.removeChannel(ch);
      chRef.current = null;
    };
  }, [roomId, me.id, me.display_name, me.speech_lang]);

  const send = useCallback((event, payload) => {
    chRef.current?.send({ type: 'broadcast', event, payload });
  }, []);

  return { members, ready, send };
}
