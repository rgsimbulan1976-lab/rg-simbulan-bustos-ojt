import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Warn when any single chunk exceeds 400 kB (compressed)
    chunkSizeWarningLimit: 400,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'src/admin/index.html'),
        secretary: resolve(__dirname, 'src/secretary/index.html'),
        staff: resolve(__dirname, 'src/staff/index.html'),
      },
      output: {
        // Split vendor code so browsers can cache React and Supabase
        // independently from the app code that changes on every deploy.
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'vendor-react'
          }
          if (id.includes('node_modules/@supabase')) {
            return 'vendor-supabase'
          }
        },
      },
    },
  },
})
