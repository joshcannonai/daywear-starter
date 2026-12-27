import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { wardrobePlugin } from './server/vite-wardrobe';
import { tryOnPlugin } from './server/vite-try-on';
import { localClosetPlugin } from './server/vite-local-closet';
import { myClosetPlugin } from './server/vite-my-closet';

export default defineConfig(({ mode }) => {
  // Empty prefix loads server values here only. Never spread these into define or import.meta.env.
  const loaded = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), localClosetPlugin(), myClosetPlugin(), wardrobePlugin(), tryOnPlugin({ env: {
      REPLICATE_API_TOKEN: process.env.REPLICATE_API_TOKEN ?? loaded.REPLICATE_API_TOKEN,
      DAYWEAR_ENABLE_IMAGE_API: process.env.DAYWEAR_ENABLE_IMAGE_API ?? loaded.DAYWEAR_ENABLE_IMAGE_API,
    } })],
    define: { __BUILD_ID__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA || process.env.RAILWAY_GIT_COMMIT_SHA || process.env.DAYWEAR_BUILD_ID || 'local-demo') },
  };
});
