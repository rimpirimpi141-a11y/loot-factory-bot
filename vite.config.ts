import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          // Emit synchronized dist/wrangler.json so Cloudflare Workers Builds
          // auto-bind DB, vars, and run_worker_first routing consistently.
          if (fs.existsSync(distDir)) {
            const distWrangler = {
              name: 'loot-factory-bot',
              main: '../worker/src/index.ts',
              compatibility_date: '2024-11-01',
              compatibility_flags: ['nodejs_compat'],
              assets: {
                directory: '.',
                binding: 'ASSETS',
                not_found_handling: 'single-page-application',
                run_worker_first: true,
              },
              d1_databases: [
                {
                  binding: 'DB',
                  database_name: 'loot_factory_db',
                  database_id: '523f7bbb-efb0-4de9-888b-9574d68bd468',
                },
              ],
              vars: {
                BOT_NAME: "Santa's Snow Vault",
                OWNER_ID: '8838351233',
                LOGS_GROUP_ID: '-5448192668',
                VERIFY_APP_URL: 'https://loot-factory.ai.studio/',
                FORCE_CHANNELS: '',
              },
              triggers: {
                crons: ['* * * * *'],
              },
            };
            fs.writeFileSync(
              path.join(distDir, 'wrangler.json'),
              JSON.stringify(distWrangler, null, 2) + '\n',
              'utf8'
            );
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
