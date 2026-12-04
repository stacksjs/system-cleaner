import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import type { CloudConfig } from '@stacksjs/types'

const SHARED_DATABASE = '/var/www/system-cleaner-shared/database/stacks.sqlite'

const RELEASE_EXCLUDES = [
  '*.sqlite',
  '*.sqlite-shm',
  '*.sqlite-wal',
  '.env.production',
  '.env.keys',
  'storage/framework/app-store',
  'storage/framework/desktop-dist',
  'storage/framework/desktop-dmg',
  'storage/framework/stx',
  'storage/framework/debugbar',
]

export const tsCloud: TsCloudConfig = {
  project: {
    name: 'SystemCleaner',
    slug: 'system-cleaner',
    region: 'us-east-1',
  },

  cloud: {
    provider: 'hetzner',
    attachTo: 'stacks',
  },

  mode: 'server',

  environments: {
    production: {
      type: 'production',
      deployBranch: 'main',
      domain: 'systemcleaner.app',
    },
  },

  sites: {
    main: {
      root: '.',
      path: '/',
      domain: 'systemcleaner.app',
      // `buddy serve` is the framework's production entrypoint (STX views +
      // /api proxy + coming-soon/maintenance gate). There is nothing for this
      // app to add on top of it, so it runs the command rather than compiling
      // a bespoke server bundle.
      start: 'bun node_modules/@stacksjs/buddy/dist/cli.js serve --port 3080',
      port: 3080,
      preStart: [
        'bun install --frozen-lockfile',
        'mkdir -p /var/www/system-cleaner-shared/database',
        `DB_CONNECTION=sqlite DB_DATABASE_PATH=${SHARED_DATABASE} APP_ENV=production NODE_ENV=production bun node_modules/@stacksjs/buddy/dist/cli.js migrate --force`,
      ],
      env: {
        PORT: '3080',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_URL: 'https://systemcleaner.app',
        API_URL: 'http://127.0.0.1:3081',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: SHARED_DATABASE,
      },
      exclude: RELEASE_EXCLUDES,
    },

    api: {
      root: '.',
      start: 'bun storage/framework/runtime/production/api.js',
      port: 3081,
      preStart: [
        'bun install --frozen-lockfile',
        'mkdir -p storage/framework/runtime/production',
        'bun build --production --target=bun --packages=external node_modules/@stacksjs/actions/dist/serve/api.js --outfile storage/framework/runtime/production/api.js',
        'mkdir -p /var/www/system-cleaner-shared/database',
      ],
      env: {
        PORT: '3081',
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_URL: 'https://systemcleaner.app',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: SHARED_DATABASE,
      },
      exclude: RELEASE_EXCLUDES,
    },

    // Redirect-only sites: the gateway answers each host with a path-preserving
    // 301 to the canonical domain, and the deploy publishes its A record at
    // Porkbun. Each `www` host is declared here rather than left to the
    // gateway's autoWww route, because DNS reconciliation only creates records
    // for hosts a site names.
    www: {
      domain: 'www.systemcleaner.app',
      redirect: { to: 'https://systemcleaner.app', status: 301 },
    },

    legacy: {
      domain: 'system-cleaner.app',
      redirect: { to: 'https://systemcleaner.app', status: 301 },
    },

    legacyWww: {
      domain: 'www.system-cleaner.app',
      redirect: { to: 'https://systemcleaner.app', status: 301 },
    },
  },

  infrastructure: {
    dns: {
      provider: 'porkbun',
      domain: 'systemcleaner.app',
    },
  },
}

const config: CloudConfig = {}

export default config
