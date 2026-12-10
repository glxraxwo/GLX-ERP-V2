import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  // The live server (Hostinger) runs the build with NODE_ENV=development, which made
  // `npm run build` produce a slow development bundle and drop the new-version check.
  // A build is always for production, so force it here.
  if (command === 'build') process.env.NODE_ENV = 'production'
  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
    },
  }
})
