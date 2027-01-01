import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The Flask backend serves the built files: /admin is index.html, the rest is under /static/admin/.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/static/admin/' : '/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  // Fonts stay separate files: the page's security policy blocks ones embedded in the CSS.
  build: { outDir: '../backend/geoattend/static/admin', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://localhost:5000' } },
}))
