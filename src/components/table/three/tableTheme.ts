import type * as THREE from 'three'
import { isTableThemeName, type TableThemeName } from '../../../theme/themeIdentity'

export { TABLE_THEME_OPTIONS, type TableThemeName } from '../../../theme/themeIdentity'

// 牌桌主题配置：把原来硬编码在 staticTableScene.ts 里的所有共享材质参数抽成数据。
// 换肤 = 换一份 TableTheme；运行时 Texture 仍由创建方注入，主题这里只保存可序列化的图片地址与变换参数。

/** MeshPhysicalMaterial 参数（排除需要创建方注入的贴图字段）。 */
export type PhysicalParams = Omit<THREE.MeshPhysicalMaterialParameters, 'map' | 'envMap'>

/** MeshStandardMaterial 参数（排除需要创建方注入的贴图字段）。 */
export type StandardParams = Omit<THREE.MeshStandardMaterialParameters, 'map' | 'envMap'>

/** 单张方形桌布纹理；由 MahjongTable3D 异步加载后注入静态场景。 */
export interface TableSurfaceTextureConfig {
  url: string
  /** 以纹理中心为轴旋转，单位为弧度。 */
  rotation?: number
  offset?: [number, number]
  repeat?: [number, number]
  /** map 会与材质底色相乘；图片主题通常使用纯白避免染色。 */
  tint?: THREE.ColorRepresentation
}

export interface TableTheme {
  /** 主题专属牌体圆角；未配置时保留原有 6 段几何，避免旧主题视觉变化。 */
  tileGeometry?: {
    segments: number
    baseRadius: number
    capRadius: number
  }
  /** 牌桌台身、鎏金边、麻将机等静态部件的材质。 */
  table: {
    /** 墨玉台面（最上层桌面）。 */
    jade: PhysicalParams
    /** 深墨玉（最底层桌身 + 麻将机内圈）。 */
    darkJade: PhysicalParams
    /** 鎏金（中层托边、内圈细线）。 */
    gold: PhysicalParams
    /** 亮金（四边金线、四角饰钉）。 */
    goldHighlight: PhysicalParams
    /** 麻将机机身侧面。 */
    machine: PhysicalParams
    /** 麻将机顶面（壁牌数 + 风位贴图）。 */
    machineTop: PhysicalParams
    /** 麻将机底面。 */
    machineBottom: PhysicalParams
  }
  /** 素面模式：不建鎏金托边/四边金线/四角饰钉。桌身仍为两层（底 + 台面）。 */
  plainSurface?: boolean
  /** 桌面呢绒纹理：给台面材质叠加程序化噪点贴图，模拟织物绒感（配合高 roughness）。 */
  tableFelt?: boolean
  /** 桌面暗角强度 0-1：台面中心亮、向四周渐暗（径向渐变压暗边缘），不传不启用。 */
  tableVignette?: number
  /** 呢绒亮度噪点范围；值越小纹理越细腻均匀。 */
  tableFeltVariation?: number
  /** 仅作为桌布纹理绘制的四向分区压线，不改变牌桌几何和玩法布局。 */
  tableGuide?: {
    dark: string
    light: string
    opacity: number
    slotDark?: string
    slotOpacity?: number
  }
  /** 中控台视觉缩放与厚度倍率；不改变牌河/牌墙坐标。 */
  machineScale?: number
  machineRelief?: number
  /** 桌身、外框等静态几何是否投影；关闭后仍接收麻将与中控台阴影。 */
  staticTableCastShadow?: boolean
  /** 外部桌布图片；优先级高于 tableFelt / tableVignette 的程序纹理。 */
  tableSurfaceTexture?: TableSurfaceTextureConfig
  /** 木质包边：台面四周一圈程序木纹框，与 plainSurface 配合。 */
  woodTrim?: boolean
  /** 木纹三段颜色（canvas 程序纹理），不传用默认深棕。 */
  woodTrimColors?: [string, string, string]
  /** 木框表面光泽参数；不传使用默认木框质感。 */
  woodTrimMaterial?: {
    roughness?: number
    metalness?: number
    clearcoat?: number
    clearcoatRoughness?: number
  }
  /** 非木质包边材质；仅在未启用 woodTrim 的主题上绘制一圈低矮硬质边框。 */
  edgeTrim?: PhysicalParams
  /** 非木质包边宽度；不传使用中等宽度，避免边框压过桌面。 */
  edgeTrimWidth?: number
  /** 非木质包边上的细金线与装饰纹样。 */
  edgeAccent?: boolean
  /** 包边金线的主题专属材质；未配置时沿用现有金属高光。 */
  edgeAccentMaterial?: PhysicalParams
  /** 包边顶面复用桌面材质，只保留深色立面，避免形成宽色带。 */
  edgeTrimTopMatchesSurface?: boolean
  /** 牌桌侧向补光；不同主题可换成相配的色温。 */
  rimLight?: {
    color: number
    intensity: number
  }
  /** 牌背渐变纹理的三段颜色（canvas 程序纹理），不传用默认绿色渐变。 */
  tileBackGradient?: [string, string, string]
  /** 牌面底色的顶部/中部/底部烘焙明暗；不传保留默认牌面。 */
  tileFaceGradient?: [string, string, string]
  /** 牌体边缘低成本 AO 强度；0/不传时禁用。 */
  tileAoIntensity?: number
  /** 麻将牌共享材质（所有牌共用的白身/绿背/牌底等）。 */
  tile: {
    /** 牌体白色侧面。 */
    side: PhysicalParams
    /** 绿色牌背层（翻面时可见的侧边）。 */
    faceSide: PhysicalParams
    /** 牌底。 */
    bottom: PhysicalParams
    /** 牌背（带绿色渐变贴图）。 */
    back: PhysicalParams
    /** 牌面（makeFaceMaterial / 图集材质共用）。 */
    face: PhysicalParams
  }
  /** 选中/高亮牌的金色材质（MeshStandardMaterial）。 */
  highlight: StandardParams
}

/** 默认主题（原 staticTableScene.ts addTable/makeFaceMaterial 的硬编码值，逐一搬入）。 */
export const defaultTableTheme: TableTheme = {
  table: {
    jade: {
      color: 0x254223,
      emissive: 0x101d0f,
      emissiveIntensity: .12,
      roughness: .4,
      metalness: .04,
      clearcoat: .72,
      clearcoatRoughness: .2,
      sheen: .22,
      sheenColor: 0x6f8d69,
      sheenRoughness: .72,
    },
    darkJade: {
      color: 0x08271c,
      emissive: 0x03140e,
      emissiveIntensity: .12,
      roughness: .48,
      metalness: .16,
      clearcoat: .36,
      clearcoatRoughness: .3,
    },
    gold: {
      color: 0xb88a38,
      emissive: 0x3a2406,
      emissiveIntensity: .3,
      roughness: .28,
      metalness: .88,
      clearcoat: .3,
      clearcoatRoughness: .2,
    },
    goldHighlight: {
      color: 0xe1b85d,
      emissive: 0x392006,
      emissiveIntensity: .35,
      roughness: .22,
      metalness: .94,
      clearcoat: .38,
      clearcoatRoughness: .16,
    },
    machine: {
      color: 0x071f17,
      roughness: .3,
      metalness: .24,
      clearcoat: .76,
      clearcoatRoughness: .16,
    },
    machineTop: {
      roughness: .3,
      metalness: .16,
      clearcoat: .66,
      clearcoatRoughness: .18,
    },
    machineBottom: {
      color: 0x020906,
      roughness: .46,
      metalness: .3,
      clearcoat: .24,
    },
  },
  tableVignette: .35,
  tableGuide: {
    dark: '#0c1a10',
    light: '#7fa888',
    opacity: .5,
    slotDark: '#061008',
    slotOpacity: .62,
  },
  plainSurface: true,
  edgeTrim: {
    color: 0x163a2c,
    emissive: 0x071a13,
    emissiveIntensity: .08,
    roughness: .52,
    metalness: .06,
    clearcoat: .2,
    clearcoatRoughness: .36,
  },
  edgeAccent: true,
  tile: {
    side: {
      color: 0xc9c9c1,
      metalness: 0,
      roughness: .31,
      clearcoat: .58,
      clearcoatRoughness: .23,
      ior: 1.46,
      specularIntensity: .34,
      specularColor: 0xfffdf3,
      envMapIntensity: .3,
    },
    faceSide: {
      color: 0x32a73a,
      metalness: 0,
      roughness: .3,
      clearcoat: .68,
      clearcoatRoughness: .18,
      ior: 1.46,
      specularIntensity: .62,
      envMapIntensity: .46,
    },
    bottom: {
      color: 0xbfc1b9,
      metalness: 0,
      roughness: .42,
      clearcoat: .38,
      clearcoatRoughness: .24,
      ior: 1.45,
      envMapIntensity: .25,
    },
    back: {
      color: 0xd1d2cb,
      metalness: 0,
      roughness: .32,
      clearcoat: .48,
      clearcoatRoughness: .26,
      ior: 1.46,
      envMapIntensity: .28,
    },
    face: {
      color: 0xd8d7ce,
      metalness: 0,
      roughness: .4,
      clearcoat: .56,
      clearcoatRoughness: .24,
      ior: 1.46,
      specularIntensity: .36,
      specularColor: 0xfffdf4,
      envMapIntensity: .3,
    },
  },
  highlight: {
    color: 0xe3b948,
    emissive: 0x7d4d08,
    emissiveIntensity: .8,
    roughness: .4,
  },
}

/** 示例主题「红木金丝」：红木台面 + 亮金丝边 + 暖白牌身，验证换肤链路用。 */
export const rosewoodTheme: TableTheme = {
  table: {
    jade: {
      color: 0x6e2f1e,
      emissive: 0x1d0a04,
      emissiveIntensity: .15,
      roughness: .38,
      metalness: .06,
      clearcoat: .58,
      clearcoatRoughness: .22,
      sheen: .28,
      sheenColor: 0x9c5f42,
      sheenRoughness: .68,
    },
    darkJade: {
      color: 0x3c160d,
      emissive: 0x160604,
      emissiveIntensity: .15,
      roughness: .5,
      metalness: .12,
      clearcoat: .34,
      clearcoatRoughness: .32,
    },
    gold: {
      color: 0xc4943f,
      emissive: 0x402706,
      emissiveIntensity: .35,
      roughness: .26,
      metalness: .9,
      clearcoat: .32,
      clearcoatRoughness: .2,
    },
    goldHighlight: {
      color: 0xe8c05e,
      emissive: 0x3f2106,
      emissiveIntensity: .4,
      roughness: .2,
      metalness: .95,
      clearcoat: .34,
      clearcoatRoughness: .16,
    },
    machine: {
      color: 0x140f0a,
      roughness: .32,
      metalness: .22,
      clearcoat: .72,
      clearcoatRoughness: .18,
    },
    machineTop: {
      roughness: .3,
      metalness: .16,
      clearcoat: .66,
      clearcoatRoughness: .18,
    },
    machineBottom: {
      color: 0x050302,
      roughness: .46,
      metalness: .3,
      clearcoat: .24,
    },
  },
  tableVignette: .45,
  tableGuide: {
    dark: '#2a120a',
    light: '#c0917a',
    opacity: .5,
    slotDark: '#120804',
    slotOpacity: .62,
  },
  plainSurface: true,
  rimLight: {
    color: 0xb45b3f,
    intensity: 1.05,
  },
  edgeTrim: {
    color: 0x3f1d13,
    emissive: 0x140703,
    emissiveIntensity: .08,
    roughness: .52,
    metalness: .06,
    clearcoat: .2,
    clearcoatRoughness: .36,
  },
  edgeTrimWidth: .65,
  edgeAccent: true,
  tileBackGradient: ['#8e3f2e', '#6d2a20', '#46170f'],
  tile: {
    side: {
      color: 0xcfc9bd,
      metalness: 0,
      roughness: .31,
      clearcoat: .58,
      clearcoatRoughness: .23,
      ior: 1.46,
      specularIntensity: .34,
      specularColor: 0xfff7e8,
      envMapIntensity: .3,
    },
    faceSide: {
      color: 0x7e3023,
      metalness: 0,
      roughness: .34,
      clearcoat: .72,
      clearcoatRoughness: .2,
      ior: 1.46,
      specularIntensity: .62,
      envMapIntensity: .46,
    },
    bottom: {
      color: 0xc2beb2,
      metalness: 0,
      roughness: .42,
      clearcoat: .38,
      clearcoatRoughness: .24,
      ior: 1.45,
      envMapIntensity: .25,
    },
    back: {
      color: 0xd8d2c4,
      metalness: 0,
      roughness: .32,
      clearcoat: .48,
      clearcoatRoughness: .26,
      ior: 1.46,
      envMapIntensity: .28,
    },
    face: {
      color: 0xe3dfd2,
      metalness: 0,
      roughness: .4,
      clearcoat: .56,
      clearcoatRoughness: .24,
      ior: 1.46,
      specularIntensity: .36,
      specularColor: 0xfff8ea,
      envMapIntensity: .3,
    },
  },
  highlight: {
    color: 0xe3b948,
    emissive: 0x7d4d08,
    emissiveIntensity: .8,
    roughness: .4,
  },
}

/** 欢乐麻将风：青绿色绒面台 + 翡翠色牌背 + 暖白牌体 + 深青外沿金线。 */
export const happyMahjongTheme: TableTheme = {
  ...defaultTableTheme,
  table: {
    ...defaultTableTheme.table,
    jade: {
      ...defaultTableTheme.table.jade,
      color: 0x2a7287,
      emissive: 0x08242e,
      emissiveIntensity: .1,
      roughness: .5,
      metalness: .02,
      clearcoat: .34,
      clearcoatRoughness: .3,
      sheen: .28,
      sheenColor: 0x4b8298,
      sheenRoughness: .76,
    },
    darkJade: {
      ...defaultTableTheme.table.darkJade,
      color: 0x082b38,
      emissive: 0x04171f,
      emissiveIntensity: .1,
      roughness: .6,
      metalness: .08,
      clearcoat: .22,
      clearcoatRoughness: .34,
    },
    gold: {
      ...defaultTableTheme.table.gold,
      color: 0xb39a42,
      emissive: 0x302808,
      emissiveIntensity: .24,
      roughness: .38,
      metalness: .72,
      clearcoat: .18,
      clearcoatRoughness: .3,
    },
    goldHighlight: {
      ...defaultTableTheme.table.goldHighlight,
      color: 0xd2bf62,
      emissive: 0x392f0b,
      emissiveIntensity: .28,
      roughness: .32,
      metalness: .78,
      clearcoat: .2,
      clearcoatRoughness: .26,
    },
    machine: {
      ...defaultTableTheme.table.machine,
      color: 0x092d32,
      roughness: .42,
      metalness: .14,
      clearcoat: .36,
      clearcoatRoughness: .3,
    },
    machineBottom: {
      ...defaultTableTheme.table.machineBottom,
      color: 0x020d10,
      roughness: .52,
      metalness: .18,
      clearcoat: .18,
    },
  },
  plainSurface: true,
  tableFelt: true,
  tableVignette: .3,
  tableGuide: {
    dark: '#0e3240',
    light: '#84bcc8',
    opacity: .5,
    slotDark: '#061a20',
    slotOpacity: .62,
  },
  woodTrim: false,
  rimLight: {
    color: 0x477a73,
    intensity: .95,
  },
  tileBackGradient: ['#2a9361', '#1e754c', '#105238'],
  edgeTrim: {
    color: 0x15545e,
    emissive: 0x08262b,
    emissiveIntensity: .14,
    roughness: .56,
    metalness: .04,
    clearcoat: .2,
    clearcoatRoughness: .36,
  },
  edgeTrimWidth: .65,
  edgeAccent: true,
  tile: {
    ...defaultTableTheme.tile,
    side: {
      ...defaultTableTheme.tile.side,
      color: 0xe5e9df,
      roughness: .42,
      clearcoat: .38,
      clearcoatRoughness: .28,
      specularIntensity: .24,
    },
    faceSide: {
      ...defaultTableTheme.tile.faceSide,
      color: 0x237e56,
      roughness: .38,
      clearcoat: .5,
      clearcoatRoughness: .24,
      specularIntensity: .42,
      envMapIntensity: .3,
    },
    bottom: {
      ...defaultTableTheme.tile.bottom,
      color: 0xd9ded5,
      roughness: .48,
      clearcoat: .28,
      clearcoatRoughness: .28,
    },
    back: {
      ...defaultTableTheme.tile.back,
      color: 0xe4e8df,
      roughness: .45,
      clearcoat: .25,
      clearcoatRoughness: .35,
      envMapIntensity: .18,
    },
    face: {
      ...defaultTableTheme.tile.face,
      color: 0xf0efe5,
      roughness: .45,
      clearcoat: .35,
      clearcoatRoughness: .28,
      specularIntensity: .28,
    },
  },
}

/** 主题注册表：按名字取主题（URL ?theme=<name> 等调试/换肤入口用）。 */
export const TABLE_THEMES: Record<TableThemeName, TableTheme> = {
  jade: defaultTableTheme,
  happyMahjong: happyMahjongTheme,
  rosewood: rosewoodTheme,
}

/** 按名字解析主题；名字未知或未提供返回 undefined（调用方回退默认主题）。 */
export function tableThemeByName(name: string | null | undefined): TableTheme | undefined {
  return isTableThemeName(name) ? TABLE_THEMES[name] : undefined
}

