import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function runGit(command: string): string | null {
  try {
    const output = execSync(command, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return output || null
  } catch {
    return null
  }
}

function resolveAppVersion(): string {
  const envVersion = (process.env.VITE_APP_VERSION || process.env.APP_VERSION || '').trim()
  if (envVersion) {
    return envVersion
  }

  const exactTag = runGit('git describe --tags --exact-match')
  if (exactTag) {
    return exactTag
  }

  const branch = runGit('git rev-parse --abbrev-ref HEAD')
  if (branch === 'dev') {
    return 'dev'
  }

  const latestTag = runGit('git describe --tags --abbrev=0')
  if (latestTag) {
    return latestTag
  }

  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as {
      version?: string
    }
    if (pkg.version && pkg.version !== '0.0.0') {
      return pkg.version.startsWith('v') ? pkg.version : `v${pkg.version}`
    }
  } catch {
    // Ignore read/parse errors and fall back to 'dev'
  }

  return 'dev'
}

function htmlTitlePlugin(title: string): Plugin {
  return {
    name: 'html-title',
    transformIndexHtml(html) {
      return html
        .replace(/<title>.*?<\/title>/, `<title>${title}</title>`)
        .replace(
          /<meta name="apple-mobile-web-app-title" content="[^"]*" \/>/,
          `<meta name="apple-mobile-web-app-title" content="${title}" />`,
        )
    },
  }
}

const appVersion = resolveAppVersion()
const appTitle = appVersion.toLowerCase() === 'dev' ? 'ChargeFlow - Dev' : 'ChargeFlow'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), htmlTitlePlugin(appTitle)],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
