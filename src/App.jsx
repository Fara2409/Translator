// «Привратник» приложения.
// Задача 1: только каркас — язык интерфейса и стартовый экран.
// Дальше сюда добавятся: вход → профиль → комнаты → разговор.
import { useEffect, useState } from 'react';
import LangSwitch from './components/LangSwitch.jsx';
import { detectLang, translator } from './lib/i18n.js';
import { getSetting, setSetting } from './lib/storage.js';

export default function App() {
  const [lang, setLang] = useState(() => detectLang(navigator.languages || [navigator.language], getSetting('lang')));
  const t = translator(lang);

  useEffect(() => {
    setSetting('lang', lang);
    document.documentElement.lang = lang;
    document.title = t('appName');
  }, [lang]);

  return (
    <main className="screen">
      <header className="topbar">
        <LangSwitch lang={lang} onChange={setLang} />
      </header>
      <section className="welcome">
        <div className="logo" aria-hidden="true">⇄</div>
        <h1>{t('appName')}</h1>
        <p className="tagline">{t('tagline')}</p>
        <p className="muted">{t('comingSoon')}</p>
      </section>
    </main>
  );
}
