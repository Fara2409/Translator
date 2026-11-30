// «Привратник» приложения: вход → профиль → список разговоров → разговор.
// Если человек пришёл по QR-ссылке (?join=...), после входа сразу попадает в разговор.
import { useEffect, useState } from 'react';
import LoginScreen from './components/LoginScreen.jsx';
import ProfileScreen from './profile/ProfileScreen.jsx';
import RoomsScreen from './rooms/RoomsScreen.jsx';
import RoomScreen from './room/RoomScreen.jsx';
import { supabase, rpcErrorKey } from './lib/supabase.js';
import { takePendingJoin } from './lib/pending.js';
import { detectLang, translator } from './lib/i18n.js';
import { getSetting, setSetting } from './lib/storage.js';

export default function App() {
  const [lang, setLang] = useState(() => detectLang(navigator.languages || [navigator.language], getSetting('lang')));
  const [session, setSession] = useState(undefined); // undefined = ещё проверяем
  const [hold, setHold] = useState(false);           // идёт смена пароля
  const [profile, setProfile] = useState(undefined); // undefined = загружаем, null = нет профиля
  const [view, setView] = useState({ name: 'rooms' });
  const [notice, setNotice] = useState('');
  const t = translator(lang);
  const user = session?.user;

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

  // Вход по QR-ссылке — когда профиль уже есть
  useEffect(() => {
    if (!profile) return;
    const token = takePendingJoin();
    if (!token) return;
    setView({ name: 'joining' });
    supabase.rpc('tr_join_room', { p_token: token }).then(({ data, error }) => {
      if (error) {
        setNotice(t(rpcErrorKey(error)));
        setView({ name: 'rooms' });
      } else {
        setView({ name: 'room', roomId: data });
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
        onSaved={(p) => { setProfile(p); setView({ name: 'rooms' }); }}
        onBack={profile ? () => setView({ name: 'rooms' }) : null}
        onDeleted={() => { setProfile(null); setView({ name: 'rooms' }); }}
      />
    );
  }

  if (view.name === 'joining') return <div className="splash">{t('joining')}</div>;

  if (view.name === 'room') {
    return (
      <RoomScreen
        key={view.roomId} t={t} user={user} profile={profile} roomId={view.roomId}
        onExit={() => setView({ name: 'rooms' })}
      />
    );
  }

  return (
    <RoomsScreen
      key={notice} t={t} lang={lang} setLang={setLang} profile={profile} notice={notice}
      onOpen={(roomId) => { setNotice(''); setView({ name: 'room', roomId }); }}
      onProfile={() => setView({ name: 'profile' })}
    />
  );
}
