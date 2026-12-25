import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { gameAssetManifest } from './scripts/gameAssetManifest.mjs'

declare const process: { env: Record<string, string | undefined> }
// 本地开发时把同源 /api/account 代理到账号服务（默认与 start-account.sh 一致的 5280 端口）。
const accountTarget = process.env.VITE_ACCOUNT_TARGET ?? 'http://127.0.0.1:5280'
// 每次构建生成唯一构建号：注入 index.html 的 app-build meta，并写到 /version.json 供在线页面轮询。
const appBuild = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

function appBuildPlugin(buildId: string) {
  return {
    name: 'app-build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'app-build', content: buildId }, injectTo: 'head' as const }]
    },
    generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void }) {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: buildId }) })
    },
  }
}

export default defineConfig({
  plugins: [vue(), gameAssetManifest(), appBuildPlugin(appBuild)],
  css: {
    postcss: {
      plugins: [{
        postcssPlugin: 'webview-theme-colors',
        Once(root, { list }) {
          // Android WebView 114 可能把复合属性里的动态 color-mix() 误算成文字色。
          // 先单独解析主题颜色，再用于边框或阴影。多层阴影各用自己的颜色。
          root.walkDecls(/^(border(?:-top|-right|-bottom|-left)?|box-shadow|text-shadow)$/, (decl) => {
            if (!decl.value.includes('color-mix(') || !decl.value.includes('var(')) return
            const layers = list.comma(decl.value).map((layer, layerIndex) => {
              const tokens = list.space(layer)
              const colorIndex = tokens.findIndex(token => token.startsWith('color-mix(') && token.includes('var('))
              if (colorIndex < 0) return layer
              const color = `--webview-${decl.prop}-color-${layerIndex}`
              decl.cloneBefore({ prop: color, value: tokens[colorIndex] })
              tokens[colorIndex] = `var(${color})`
              return tokens.join(' ')
            })
            decl.value = layers.join(', ')
          })
        },
      }],
    },
  },
  optimizeDeps: { entries: ['index.html'] },
  test: {
    // 限定测试发现根目录，避免命令行的 `src` 子串过滤误扫 tmp/.pnpm-store
    // 中带有 src 路径的历史工作区副本。
    dir: './src',
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
  // 相对 base：可部署到站点根路径或任意子目录。
  // 注意：静态站点须以「目录 + 尾斜杠」形式访问（/项目名/），否则 ./ 相对解析会错位。
  base: './',
  server: {
    port: 4173,
    proxy: {
      // 线上由 nginx 同源反代 /api/account/ 到 NAS 上的账号服务容器；本地开发用此代理联调。
      '/api/account': {
        target: accountTarget,
        changeOrigin: true,
      },
    },
    watch: {
      // 编辑器「另存为重命名」会在源码目录留下 `.xxx.ts.<pid>.tmpdir` 临时目录，
      // 且编辑器/其他进程持有 tmp 目录下文件锁时 watcher 在 Windows 上报 EBUSY
      // 直接崩溃 dev server。忽略这类路径与整个 tmp 目录。
      ignored: ['**/.selfHostConfig.ts.*.tmpdir/**', '**/*.tmp', '**/*.tmpdir/**', 'tmp/**'],
    },
  },
})
