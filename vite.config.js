import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base — путь, по которому сайт открывается на GitHub Pages:
// https://fara2409.github.io/Translator/
// Должен совпадать с названием репозитория (с учётом регистра букв).
export default defineConfig({
  plugins: [react()],
  base: '/Translator/',
});
