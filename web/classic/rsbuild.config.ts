import { readFileSync } from 'node:fs'
import path from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'
import { defineConfig, loadEnv } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const packageRoot = (name: string, levels = 1) => {
  let directory = path.dirname(require.resolve(name))
  for (let index = 0; index < levels; index++) {
    directory = path.dirname(directory)
  }
  return directory
}
const semiUiDir = packageRoot('@douyinfe/semi-ui', 2)
const semiEntry = path.join(semiUiDir, 'lib/es/index.js')
// Semi marks its re-export entry as side-effectful for one base stylesheet.
// The app imports that stylesheet explicitly. Leave a changed upstream entry
// untouched if a future Semi version adds initialization or another import.
const canSplitSemiEntry = readFileSync(semiEntry, 'utf8')
  .split(/\r?\n/)
  .every((line) => {
    const stmt = line.trim()
    return (
      !stmt ||
      stmt === "import './_base/base.css';" ||
      /^\/\*(?:[^*]|\*(?!\/))*\*\/$/.test(stmt) ||
      /^export \{[\w ,$]+\} from (?:'[^']+'|"[^"]+");$/.test(stmt)
    )
  })
const semiDateFnsDir = path.dirname(
  require.resolve('date-fns', { paths: [semiUiDir] }),
)
const visactorRoot = packageRoot('@visactor/vchart')

export default defineConfig(({ envMode }) => {
  const env = loadEnv({ mode: envMode, prefixes: ['VITE_'] })
  const clientServerUrl =
    process.env.VITE_REACT_APP_SERVER_URL ||
    env.rawPublicVars.VITE_REACT_APP_SERVER_URL ||
    ''
  const proxyServerUrl =
    clientServerUrl ||
    'http://localhost:3000'
  const isProd = envMode === 'production'
  const splitSemiEntry = isProd && canSplitSemiEntry
  const devProxy = Object.fromEntries(
    (['/api', '/mj', '/pg'] as const).map((key) => [
      key,
      { target: proxyServerUrl, changeOrigin: true },
    ]),
  ) as Record<string, { target: string; changeOrigin: boolean }>

  return {
    plugins: [pluginReact()],
    source: {
      entry: {
        index: splitSemiEntry
          ? ['@douyinfe/semi-ui/lib/es/_base/base.css', './src/index.jsx']
          : './src/index.jsx',
      },
      define: {
        'import.meta.env.VITE_REACT_APP_SERVER_URL': JSON.stringify(
          clientServerUrl,
        ),
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        // Shared UI sits outside the Classic package. Use this app's React even
        // in its standalone Docker build, which installs only Classic dependencies.
        react: path.dirname(require.resolve('react/package.json')),
        '@visactor/react-vchart': packageRoot('@visactor/react-vchart'),
        '@visactor/vchart': visactorRoot,
        '@visactor/vchart-semi-theme': packageRoot(
          '@visactor/vchart-semi-theme',
        ),
        '@douyinfe/semi-ui/dist/css/semi.css': path.resolve(
          semiUiDir,
          'dist/css/semi.css',
        ),
        'date-fns': semiDateFnsDir,
      },
    },
    html: {
      template: './index.html',
    },
    server: {
      host: '0.0.0.0',
      strictPort: false,
      proxy: devProxy,
    },
    output: {
      minify: isProd,
      target: 'web',
      distPath: {
        root: 'dist',
      },
    },
    performance: {
      removeConsole: isProd ? ['log'] : false,
      buildCache: false,
    },
    tools: {
      rspack: {
        module: {
          rules: [
            ...(splitSemiEntry
              ? [{ include: semiEntry, sideEffects: false }]
              : []),
            {
              test: /src[\\/].*\.js$/,
              type: 'javascript/auto',
              use: [
                {
                  loader: 'builtin:swc-loader',
                  options: {
                    jsc: {
                      parser: {
                        syntax: 'ecmascript',
                        jsx: true,
                      },
                      transform: {
                        react: {
                          runtime: 'automatic',
                          development: !isProd,
                          refresh: !isProd,
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  }
})
