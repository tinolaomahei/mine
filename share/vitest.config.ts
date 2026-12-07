import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { testTimeout: 20_000 },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        // a real-looking key for tests only
        bindings: { SHARE_KEY: 'dGVzdC1rZXktdGVzdC1rZXktdGVzdC1rZXktMTIzNDU=', SHARE_NAME: 'Test shares', VIEW_HOST: '', MAX_FILE_MB: '1' },
      },
    }),
  ],
})
