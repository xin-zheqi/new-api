import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'

const directory = path.dirname(fileURLToPath(import.meta.url))
const panelDirectory = path.join(directory, 'src/backup-panel')
const keys = new Set<string>()
for (const file of readdirSync(panelDirectory).filter((file) =>
  file.endsWith('.tsx')
)) {
  const source = readFileSync(path.join(panelDirectory, file), 'utf8')
  for (const match of source.matchAll(/\bt\(\s*['"]([^'"\n]+)['"]/g)) {
    keys.add(match[1])
  }
}
const resources: Record<string, { translation: Record<string, string> }> = {}
for (const language of ['en', 'zh', 'zh-TW', 'fr', 'ja', 'ru', 'vi']) {
  const dictionary = JSON.parse(
    readFileSync(
      path.join(directory, `src/i18n/locales/${language}.json`),
      'utf8'
    )
  ) as { translation: Record<string, string> }
  resources[language] = {
    translation: Object.fromEntries(
      [...keys].map((key) => [key, dictionary.translation[key] ?? key])
    ),
  }
}

export default defineConfig({
  plugins: [pluginReact(), pluginTailwindcss()],
  source: {
    entry: { index: './src/backup-panel/main.tsx' },
    define: { PANEL_TRANSLATIONS: JSON.stringify(resources) },
  },
  resolve: { alias: { '@': path.resolve(directory, './src') } },
  html: { title: 'New API · Backup operations' },
  server: {
    host: '127.0.0.1',
    port: 8089,
    proxy: { '/backup/api': { target: 'http://127.0.0.1:8088' } },
  },
  output: {
    assetPrefix: '/backup/',
    distPath: { root: 'dist-backup-panel' },
    target: 'web',
  },
})
