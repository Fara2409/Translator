// «Привратник» приложения: вход → профиль → быстрый перевод (главный экран).
// Оттуда: разговор на нескольких телефонах (комнаты) и «Войти в разговор» (QR или 6 цифр).
// Если человек пришёл по QR-ссылке (?join=...), после входа сразу попадает в разговор.
import { useEffect, useState } from 'react';
import LoginScreen from './components/LoginScreen.jsx';
import ProfileScreen from './profile/ProfileScreen.jsx';
import QuickScreen from './quick/QuickScreen.jsx';
import RoomsScreen from './rooms/RoomsScreen.jsx';
import RoomScreen from './room/RoomScreen.jsx';
import JoinScreen from './join/JoinScreen.jsx';
import { supabase, rpcErrorKey } from './lib/supabase.js';
import { takePendingJoin } from './lib/pending.js';
import { detectLang, translator } from './lib/i18n.js';
import { getSetting, setSetting } from './lib/storage.js';

export default function App() {
  const [lang, setLang] = useState(() => detectLang(navigator.languages || [navigator.language], getSetting('lang')));
  const [session, setSession] = useState(undefined); // undefined = ещё проверяем
  const [hold, setHold] = useState(false);           // идёт смена пароля
  const [profile, setProfile] = useState(undefined); // undefined = загружаем, null = нет профиля
  const [view, setView] = useState({ name: 'quick' });
  const [notice, setNotice] = useState('');
  const t = translator(lang);
  const user = session?.user;
  const go = (name, extra = {}) => setView({ name, ...extra });

  useEffect(() => {
    setSetting('lang', lang);
    document.documentElement.lang = lang;
    document.title = t('appName');
  }, [lang]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Профиль переводчика
  useEffect(() => {
    if (!user) { setProfile(undefined); return; }
    supabase.from('tr_profiles').select('*').eq('id', user.id).maybeSingle()
      .then(({ data }) => setProfile(data ?? null));
  }, [user?.id]);

  // Вход по QR-ссылке (открыли ссылку в браузере) — когда профиль уже есть
  useEffect(() => {
    if (!profile) return;
    const token = takePendingJoin();
    if (!token) return;
    go('joining');
    supabase.rpc('tr_join_room', { p_token: token }).then(({ data, error }) => {
      if (error) {
        setNotice(t(rpcErrorKey(error)));
        go('rooms');
      } else {
        go('room', { roomId: data });
      }
    });
  }, [profile?.id]);

  if (session === undefined || (user && profile === undefined)) {
    return <div className="splash">{t('loading')}</div>;
  }
  if (!session || hold) {
    return <LoginScreen lang={lang} setLang={setLang} t={t} onHold={setHold} />;
  }

  if (!profile || view.name === 'profile') {
    return (
      <ProfileScreen
        t={t} lang={lang} setLang={setLang} user={user} profile={profile}
        onSaved={(p) => { setProfile(p); go('quick'); }}
        onBack={profile ? () => go('quick') : null}
        onDeleted={() => { setProfile(null); go('quick'); }}
      />
    );
  }

  switch (view.name) {
    case 'joining':
      return <div className="splash">{t('joining')}</div>;
    case 'room':
      return (
        <RoomScreen
          key={view.roomId} t={t} user={user} profile={profile} roomId={view.roomId}
          onExit={() => go('rooms')}
        />
      );
    case 'join':
      return <JoinScreen t={t} onJoined={(roomId) => go('room', { roomId })} onBack={() => go(view.back || 'quick')} />;
    case 'rooms':
      return (
        <RoomsScreen
          key={notice} t={t} lang={lang} setLang={setLang} profile={profile} notice={notice}
          onOpen={(roomId) => { setNotice(''); go('room', { roomId }); }}
          onJoin={() => go('join', { back: 'rooms' })}
          onBack={() => go('quick')}
        />
      );
    default:
      return (
        <QuickScreen
          t={t} lang={lang} setLang={setLang} user={user} profile={profile}
          onRooms={() => go('rooms')}
          onJoin={() => go('join', { back: 'quick' })}
          onProfile={() => go('profile')}
        />
      );
  }
}
