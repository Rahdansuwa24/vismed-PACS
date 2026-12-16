import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react-router-dom',
      'lucide-react',
      'react-icons',
      'axios'
    ]
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/pacs': 'http://127.0.0.1:3000',
      '/auth': 'http://127.0.0.1:3000',
      '/dicom-web': 'http://127.0.0.1:3000',
      '^/ohif/app-config[.]js$': 'http://127.0.0.1:3000',
      '^/ohif(?:-patient)?(/|$)': 'http://127.0.0.1:8080',
      '/mwl': 'http://127.0.0.1:3000',
      '/ai': 'http://127.0.0.1:3000',
      '/simulate': 'http://127.0.0.1:3000'
    }
  }
})
