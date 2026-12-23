import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Serves /api/triage and /api/followup during `npm run dev`
// (on Vercel the real functions in /api are used).
// Keys can be put in a local .env.local file (never committed).
const LOCAL_API = ['triage', 'followup']
function localApi() {
  return {
    name: 'kural-local-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res, next) => {
        const name = (req.url || '').split('?')[0].replace(/^\/+|\/+$/g, '')
        if (!LOCAL_API.includes(name)) return next()
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.js`)
          return await mod.default(req, res)
        } catch (e) {
          return next(e) // a broken /api file must not stop the dev server
        }
      })
    }
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'GEMINI_MODEL', 'GROQ_MODEL']) {
    if (env[k] && !process.env[k]) process.env[k] = env[k]
  }
  return {
  plugins: [
    localApi(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'KURAL – Disaster SOS',
        short_name: 'KURAL',
        description: 'AI disaster SOS app for Tamil Nadu',
        lang: 'ta',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0F1A2A',
        theme_color: '#0F1A2A',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}']
      }
    })
  ]
}
})
