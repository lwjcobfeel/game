// 座位默认头像资产：4 张按座位取，全部复用项目自制的吉安角色头像（public/avatars/<id>.webp）。
// 联机真人使用外部头像 URL，加载失败时由各渲染点回退到这里的座位默认头像。
const AVATAR_BASE = `${import.meta.env.BASE_URL}avatars/`
const AVATAR_NAMES = ['jizhou', 'qingyuan', 'jishui', 'yongfeng']

export const DEFAULT_AVATARS = AVATAR_NAMES.map((name) => `${AVATAR_BASE}${name}.webp`)

/** 座位 → 本地默认头像（取模 4；0 吉州薄酥 / 1 青原土鸡 / 2 吉水腐竹 / 3 永丰霉鱼）。 */
export function defaultAvatarForSeat(seat: number): string {
  return DEFAULT_AVATARS[((seat % 4) + 4) % 4]
}
