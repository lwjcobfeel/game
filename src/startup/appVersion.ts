// 发版自动更新：入口 index.html 每次构建都会注入唯一的 app-build 标识，并产出 /version.json。
// 运行中的页面定期（及回到前台时）比对自身构建号与线上 version.json：
// - 一致：继续运行；
// - 不一致：说明线上已发布新版本，旧页面不再继续写入（服务端也会拒绝旧版协议的保存），
//   在大厅时自动整页刷新；对局中提示「发现新版本」，等本局结束回到大厅或点「继续/刷新」时再刷新。

export const APP_BUILD_META_NAME = 'app-build'

/** 读取入口 HTML 注入的本次页面构建号；取不到（开发环境 / 测试）返回空串。 */
export function readOwnAppBuild(doc: Pick<Document, 'querySelector'> | null =
  typeof document === 'undefined' ? null : document): string {
  try {
    const meta = doc?.querySelector(`meta[name="${APP_BUILD_META_NAME}"]`)
    const content = meta?.getAttribute('content') ?? ''
    return content.trim()
  } catch {
    return ''
  }
}

/** 线上构建号与当前页面不同（且两者都合法）即视为有新版本。 */
export function isNewAppBuild(ownBuild: string, remoteBuild: unknown): boolean {
  return Boolean(ownBuild)
    && typeof remoteBuild === 'string'
    && remoteBuild.length > 0
    && remoteBuild !== ownBuild
}

export interface AppVersionFetchOptions {
  fetchImpl?: typeof fetch
  /** 站点入口地址（用于解析相对路径）；默认当前 document.baseURI。 */
  baseUri?: string
  now?: () => number
}

/** 拉取线上 version.json 里的构建号；网络/解析异常时返回 null（不影响正常游戏）。 */
export async function fetchRemoteAppBuild(options: AppVersionFetchOptions = {}): Promise<string | null> {
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'undefined' ? null : fetch)
  const baseUri = options.baseUri ?? (typeof document === 'undefined' ? '' : document.baseURI)
  if (!fetchImpl || !baseUri) return null
  try {
    const stamp = (options.now ?? Date.now)()
    const url = new URL(`version.json?t=${stamp}`, baseUri).href
    const response = await fetchImpl(url, { cache: 'no-store' })
    if (!response.ok) return null
    const data = await response.json() as { build?: unknown }
    return typeof data?.build === 'string' && data.build.trim() ? data.build.trim() : null
  } catch {
    return null
  }
}
