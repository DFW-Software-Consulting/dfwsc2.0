import { defineConfig } from 'vitest/config'
import { readRequestedWorkers } from './src/__tests__/helpers/parallel/resources'

// Test files run in parallel, one database per worker. TEST_WORKERS=1 is the serial run.
const workers = readRequestedWorkers()

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    fileParallelism: workers > 1,
    maxWorkers: workers,
    globalSetup: './src/__tests__/helpers/parallel/global-setup.ts',
    setupFiles: ['./src/__tests__/helpers/parallel/setup-worker-database.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      include: ['src/**/*.ts'],
      // index.ts and server.ts are process entry points (started via node dist/server.js),
      // not unit-testable, so they are excluded from coverage.
      exclude: ['src/**/*.test.ts', 'src/**/__tests__/**', 'src/index.ts', 'src/server.ts'],
      reportOnFailure: true,
      // Baseline thresholds reflecting current coverage; ratchet these up as coverage improves.
      // Branches was 80 before vitest 4, whose v8 coverage remapping reports branches ~4 points lower.
      thresholds: {
        statements: 87,
        branches: 79,
        functions: 82,
        lines: 87,
      },
    },
    env: {
      NODE_ENV: 'test',
      STRIPE_SECRET_KEY: 'sk_test_1234567890',
      STRIPE_WEBHOOK_SECRET: 'whsec_test1234567890',
      DATABASE_URL: process.env.DATABASE_URL ?? '',
      JWT_SECRET: 'test_jwt_secret_minimum_32_characters_long_random_string',
      JWT_EXPIRY: '1h',
      FRONTEND_ORIGIN: 'http://localhost:5173',
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      SMTP_USER: 'test',
      SMTP_PASS: 'test',
    },
  },
})
