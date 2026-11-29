import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const backend = loadEnv(mode, '.', 'TRACKVELIO_').TRACKVELIO_API_TARGET || 'http://127.0.0.1:8000'
  const proxy = {
    '/api': { target: backend, changeOrigin: true },
    '/ws': { target: backend, ws: true },
  }
  return { plugins: [react(), tailwindcss()], server: { proxy }, preview: { proxy } }
})
