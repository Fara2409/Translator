import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { capturePendingJoin } from './lib/pending.js';

// Открыли ссылку из QR-кода — запоминаем её до входа в аккаунт.
capturePendingJoin();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Регистрируем Service Worker (только в собранной версии, не при разработке).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  });
}
