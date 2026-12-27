# 吉安麻将

![Node.js](https://img.shields.io/badge/Node.js-%5E20.19.0%20%7C%7C%20%3E%3D22.12.0-339933?logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-12.18.0-F69220?logo=pnpm&logoColor=white)
![Vue](https://img.shields.io/badge/Vue-3.5-42b883?logo=vuedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)

一款使用 Vue 3 和 Three.js 实现的四人单机麻将游戏：**吉安麻将·推精**。玩家与三名本地 AI 对战，采用无限局闯关 + 底注金额模式，不需要联机，也不需要其他玩法规则。

> 规则按吉安推精实现，实际行为以游戏内「玩法说明」和 `src/components/RulesPanel.vue` 为准。

## 游戏玩法

- 大厅单卡布局：顶部赛区进度条（当前赛区 / 第几季 / 四站路线 / 赛区排名 · 角色图鉴 · 成就墙 · 排行榜入口），上段「我的信息」（角色、余额、存入、同步状态），中段「对手墙」（本赛季对手池与在座三家的余额与存入），底部居中「开始游戏」。
- 右上角设置包含：主题、声音（总开关 / 背景音乐 / 音效与曲目）、玩法说明、排行榜开关（默认参与）、重置本轮进度。
- **底注与起始资金**：全场固定 1 元场（底注 1 元，1 底分 = 1 元），不提供自定义底注；每人上场（新号 / 破产重开 / 切换赛区 / 重置本轮）带 1500 元，余额不足 1 元即破产。每局赢家胡牌时，另外三家各自在胡牌项上最多出 300 元（1 元底注为 300 元；赢家实收 = 三家封顶后支付之和，三家合计最多 900，四家零和），超出时按各家原应付比例压到 300；只封胡牌，精分照常结算，杠分仍当场结算。
- **四赛区闯关**：吉安 → 江西 → 全国 → 世界。每季 12 支队伍（本家 + 11 位对手；吉安市级为本家 + 12 位吉安角色）：对手按出场顺序依次上场（角色强度藏在 AI 数值里），余额不足 1 元换下一位；换人时在场所有人余额向起始资金对齐：超出部分自动存入各自账户，低于部分用各自存入回补到起始资金（存入不足补多少算多少，没有存入则保持原余额），总资产始终为「桌上余额 + 存入」不变；最后按「桌上余额 + 存入」总资产排名（被打光者也按总金额列入名次）。大厅「赛区排名」实时展示本赛季本家与全部对手的总资产名次：在座看当前余额 + 存入，被淘汰的定格在出局当局结算后的金额（亏损按负数计，旧存档缺记录时标为未记录），未上场的排在末尾不参与名次，前 2 名标为晋级区。市 / 省 / 国前 2 名晋级（另一位前 2 名作随行种子）；世界赛前 2 名卫冕（每季重抽 10 国）、3/4 名降回全国；中途破产时吉安强制重开、其余降一级并按该级起始资金重新发放。已到达（通关过）的赛区可在大厅赛区路线点 ↺ 随时切回去重打（该赛区新开一季、余额按起始资金重发，最高赛区记录 / 解锁 / 图鉴 / 成就保留）。
- **角色解锁与图鉴**：新档解锁吉安 13 位角色；江西 10 位、全国 34 位、世界 30 位角色靠击败解锁，也可在大厅「角色图鉴」用余钱（总资产超过起始资金的部分）购买已到达赛区的图鉴角色。全国 34 / 世界 30 每季随机抽 10 位 + 上级种子。
- **成就墙与排行榜**：大厅记录赛区冠军、牌局（杠精 / 冲关 / 霸王精）、图鉴收集与历程成就；公开排行榜按最高赛区 → 冠军数 → 胡牌数排名，默认上榜（设置里可关闭），公开显示总玩家数与近 7 天活跃人数。
- **断点续玩**：每局发牌时记录牌山种子（洗好的一副环状牌墙 + 两次骰点）；对局中在每个回合决策前 / 出牌待响应时把完整盘面与恢复点写入存档快照（手牌、牌墙、弃牌、副露、精牌、当前行动者等），中途退出或刷新后点「开始游戏」从同一手牌继续（同一副牌山，不能靠重开换牌或反复坐庄）；若停在开局动画期间尚无快照，则用同一副牌山与同骰点重放发牌；一局结算后清掉快照与种子。设置里的「重置本轮进度」作废当前赛季存档并恢复起始资金（保留账号、赛区、角色解锁、图鉴与成就）。
- **AI**：三名本地启发式 AI，按角色绑定不同的牌风数值（保留在 `src/game/core/local/rivalProfiles.ts`），不提供界面上的打法风格设置。
- **牌桌与表现**：Three.js 3D 牌桌、手牌/牌墙/弃牌/副露、骰子与翻精演出、听牌提示与待牌数量；三种主题（默认墨玉 `jade`、欢乐麻将 `happyMahjong`、红木金丝 `rosewood`）；移动端竖屏提示切换横屏。
- **对局回放**：只保存在本机 IndexedDB，不上传服务器；支持查看、导出牌谱、导入牌谱、删除与保留场数策略。
- **账号**：通过同源 `/api/account/*` 保存角色、余额、存入、赛区进度（赛区 / 赛季 / 对手池 / 已解锁角色 / 成就 / 排行榜开关）与未打完存档；本机 localStorage 缓存，离线可继续游玩并自动重试保存，云端已被其他设备更新时弹出冲突选择（保留本机 / 载入云端）。退出登录时若本机有未保存改动会先尝试保存，离线或保存失败则取消退出，避免丢进度。

### 当前主要规则

- 底注与起始资金：全场固定 1 元场（底注 1 元，1 底分 = 1 元），每人上场带 1500 元，余额不足 1 元破产；每局赢家胡牌时，另外三家各自在胡牌项上最多出 300 元（赢家实收 = 三家封顶后支付之和，三家合计最多 900，四家零和），超出时按各家原应付比例压到 300，只封胡牌、精分照常结算，杠分仍当场结算。
- 翻牌推精：开局翻开一张指示牌（不算精），按万/筒/索 1→9→1、风 东南西北、箭 中发白 的顺序，向后推一张为正精（2 分）、再推一张为副精（1 分）。精牌可当任意牌使用，可打出，不能吃碰；自摸或杠上开花时手牌有精当万能牌用不能胡，只有无精或精全部还原（德国）才能胡；点炮与抢杠要求手牌无精且自己已经博精。
- 精分：每局必算，无论是否有人胡牌；1 精分 = 1 个底分（底注 1 元时 1 精分 = 1 元）。正精每张 2 分、副精每张 1 分，另外三家各付一份；打到自己牌河且未被拿走同样计入。
- 冲关 / 霸王精 / 杠精：精分满 5 分冲关，每家付「精分 ×（精分 − 3）」个底分；全场只有你一家有精（其余三家正副精一张都没有，不分正副）为霸王精，精分再 ×2；只要其他任意一家也有精就不算霸王精；集齐 4 张同种精为杠精，正精每家 40 个底分、副精每家 20 个底分，另计且不参与冲关与霸王倍率。结算面板逐家拆出「牌（胡牌）」与「精（精分）」两项输赢及正副精张数。
- 德国、博精、点炮与抢杠：自摸与杠上开花时，胡牌一张精都没有或精全部按原牌面使用（精还原）为德国；点炮与抢杠要求同时满足手牌一张精都没有（无精德国）且自己已经博精（自己牌河里有打出的正/副精）：手里有精（哪怕精还原）或没博精都不能点炮/抢杠，只能自摸；手牌有精当万能牌用时一律不能胡。德国胡分 ×2，且 5 个底注并入基数一起乘倍数（与自摸、庄家、博精等倍数连乘）；精牌打进牌河且未被拿走即博精，每打出一张正精 ×4、副精 ×2，博精只加胡分不解锁胡牌，但它是点炮/抢杠的前提（没博精只能自摸）。
- 牌型与番数：平胡 1 番；七对子、大七对、十三烂各 2 番；七星十三烂 4 番；十三幺 8 番；天胡/地胡固定 10 番。
- 吃碰杠与字牌顺子：仅下家可吃；除数牌顺子外，任意三种不同风牌、中发白均可成顺；明杠由点杠者单独出 3 个底分（其余两家不出）；补杠按明杠计算，由当初打出被碰那张牌的家单独出 3 个底分；暗杠由其余三家各出 2 个底分，开杠立结并从牌尾补牌；补杠可被抢胡。
- 胡牌收付：基础胡分 = 底注 × 牌型番数（德国 +5 底注并入基数）；自摸、庄家、抢杠、杠上开花、博精、德国按倍率连乘；普通点炮时点炮者那一笔再 ×2；与庄家相关的一笔 ×2。
- 跟庄：开局第一圈，庄家首弃后三位闲家首张弃牌都与庄家相同，庄家向三家各付 1 个底分（中途被吃、碰、杠、胡则中断）。
- 过手（失碰 / 漏胡）：能碰不碰，过手前不能再碰；能胡不胡，过手前只能胡更大的牌；自己的下个回合开始后解除。
- 四赛区闯关：吉安 → 江西 → 全国 → 世界；每季 12 支队伍，前 2 名晋级（种子随行）、世界前 2 卫冕、3/4 名留级或降级、中途破产吉安重开其余降一级；已通关赛区可从大厅赛区路线切回重打；角色靠击败或用余钱购买图鉴解锁；大厅提供角色图鉴、成就墙与公开排行榜。

## 声明

本游戏为纯娱乐单机棋牌游戏，采用吉安推精规则，仅提供玩家与本地电脑 AI 的对局。游戏内所有余额、底注、存入、积分与道具均仅为本游戏内部虚拟娱乐数值，不具备任何现金价值，不可兑换人民币、实物或有价资产，不支持任何形式的回购、变现、折现或线下结算。用户确认知晓：本游戏不提供赌博相关任何功能，也不含充值、提现或玩家间交易功能。

用户承诺，不得利用本游戏及对局结果实施赌博、变相赌博行为，包括但不限于：

1. 以本游戏对局结果为依据，在线下通过微信、支付宝或其他任何渠道进行现金、财物赌注或结算输赢；
2. 在账号用户名或其他可公开信息中发布赌博邀约、赌资结算联系方式、赌博黑话等信息；
3. 组织、招揽或协助他人利用本游戏开展线下赌局、传递赌博联络信息。

本游戏为单机人机对战，不含联机、聊天、语音、好友或其他用户间互动功能，也不提供任何真实货币交易或提现服务。账号仅用于保存角色与对局进度（由部署者提供存储）；用户应妥善保管自己的账号与密码。

用户如实施赌博等违法违规行为，一切法律责任由该用户本人自行承担，与本游戏及部署者无关。

用户如发现他人利用本游戏进行赌博或违规邀约，请勿参与，并可向有关部门反映。

### 免责提示

本游戏仅提供单机娱乐技术服务，无法监控也无法参与用户游戏之外的线下私下转账、财物交易或其他行为。若用户之间在游戏外进行赌博、财物往来，该行为与本游戏及部署者无关，由此产生的全部纠纷与法律后果均由参与该行为的用户自行承担。

### 部署与运营免责声明

本软件为娱乐软件，部署者（含服务器所有者、运维人员）使用本项目时，应自行确保：

1. 部署与运营行为符合部署所在地的法律法规，仅在合法合规的场景下运行本软件；
2. 不得利用本项目从事赌博、变相赌博或任何其它违法违规活动；
3. 若本软件被用于任何违法违规用途，由此产生的全部法律责任由实际部署者、运营者自行承担。

## 技术栈

| 分类 | 技术 |
| --- | --- |
| 前端框架 | Vue 3（Composition API、单文件组件） |
| 开发语言 | TypeScript |
| 3D 渲染 | Three.js |
| 构建工具 | Vite 8 |
| 类型检查 | vue-tsc |
| 测试 | Vitest（单元 / 流程 / 契约测试） |
| 账号服务 | Node.js 原生 HTTP 模块（`server/account/`，无第三方依赖） |
| 包管理 | pnpm 12.18.0（`pnpm-lock.yaml`） |

## 前端架构

`App.vue` 只做应用级组合：装配大厅、牌桌 HUD、结算层、回放、账号与声明弹窗。界面通过 `GamePort`（`src/game/core/contracts/`）消费对局能力，吉安推精本地引擎实现在 `src/game/variants/jianan/`。

```text
Vue 页面与组件
      │
      ▼
GamePort（core/contracts）
      └─ 本地引擎：useJiananGame（variants/jianan）
           ├─ 规则 / 番型 / 计分（core/rules、variants/jianan/jiananScoring、jiananRules）
           ├─ 状态 / 开局 / 回合编排 / 杠 / 结算（jiananState、jiananOpening、jiananTurnOrchestrator、jiananKong、jiananSettlement）
           ├─ 本地 AI 控制器与角色牌风数值（jiananControllers、core/local/rivalProfiles）
           ├─ 金额换算（core/local/tableMoney）
           └─ 回放录制钩子（game/replay）
```

- `src/game/core/`：共享契约、规则、本地状态、控制器与表现层（音频、头像、布局与时机）。
- `src/game/variants/jianan/`：吉安推精的规则、开局翻精、回合、杠、结算、选择器与 AI 控制器。
- `src/game/shared/`：计时器、降级节奏、跟庄、AI 牌风数值、共享选择器与结算辅助。
- `src/game/replay/`：回放录制与 IndexedDB 存储、导入导出、回放播放。
- `src/account/`：云端账号接口客户端（`cloud/`）与本地账号状态（`local/`，同步、冲突、断点存档、重置进度）。
- `src/components/`：大厅单卡、设置弹窗、账号弹窗、回放、结算、声明、牌桌 HUD 与 Three.js 场景。
- `src/theme/`：主题清单、主题变量与展示配置；`src/startup/`：启动资源预加载；`style.css`：全局样式。

## 目录结构

```text
.
├─ public/                       # 构建时原样复制的静态资源
│  ├─ audio/                     # 背景音乐、操作与牌面语音
│  ├─ avatars/                   # 角色头像
│  ├─ effects/ themes/           # 特效与主题预览
│  ├─ tiles/                     # 麻将牌面图片
│  ├─ game-assets-sw.js          # 静态资源 Service Worker
│  └─ site.webmanifest / robots.txt / sitemap.xml / favicon.svg / social-preview.jpg
├─ scripts/
│  └─ gameAssetManifest.mjs      # 构建期资源清单生成插件
├─ server/account/               # 云端账号服务（Node 原生 HTTP + 文件加密存储）
│  ├─ server.mjs                 # HTTP 入口、路由（含公开排行榜）、限流、密文读写
│  ├─ accountCore.mjs            # 账号/会话/密码哈希/限流核心（含测试）
│  ├─ characterCatalog.mjs       # 87 个角色目录（与前端表同步）
│  ├─ progressionRules.mjs       # 赛区进度校验/兜底与排行榜汇总
│  ├─ fileCrypto.mjs             # AES-256-GCM 文件加密（含测试）
│  ├─ start-account.sh           # 启动/重建账号容器
│  └─ data/                      # 运行时数据（不进仓库）
├─ src/
│  ├─ App.vue                    # 应用组合根
│  ├─ main.ts / mountGame.ts     # 入口
│  ├─ style.css                  # 全局样式
│  ├─ env.d.ts / theme/ / startup/
│  ├─ account/
│  │  ├─ cloud/cloudAccountApi.ts
│  │  └─ local/localAccountStore.ts (+test)
│  ├─ components/
│  │  ├─ lobby/                  # LobbyView、AccountStatsCard、RivalProgressCard、LobbySettingsDialog
│  │  ├─ account/                # AccountGate、AccountConflictDialog
│  │  ├─ legal/                  # DisclaimerDialog、useDisclaimerGate
│  │  ├─ replay/                 # ReplayListView、ReplayViewer、Timeline/EventLog/InfoBoard
│  │  ├─ settlement/             # SettlementOverlay
│  │  ├─ shell/                  # GameShellHeader、OrientationGate
│  │  ├─ table/                  # GameTableHud 与 Three.js 子模块（table/three）
│  │  ├─ RulesPanel.vue / MahjongTable3D.vue / PlayerSeat.vue / MahjongTile.vue
│  ├─ content/disclaimer.ts      # 用户声明文案（与 README 声明同步）
│  ├─ game/
│  │  ├─ core/                   # contracts / rules / controllers / local / presentation
│  │  ├─ shared/                 # runtime / rules / selectors / settlement / ai
│  │  ├─ variants/jianan/        # 吉安推精引擎与规则、AI、控制器
│  │  └─ replay/                 # 回放录制、存储、导入导出与播放
│  └─ ...
├─ index.html
├─ vite.config.ts / tsconfig.json
├─ package.json / pnpm-lock.yaml
├─ README.md / AGENTS.md / .env.example
└─ LICENSE
```

`dist/`、`node_modules/`、`tmp/` 属于生成物或本地工作文件，不应作为业务源码维护。

## 安装与本地运行

前置条件：Node.js `^20.19.0 || >=22.12.0`，pnpm 12.18.0（`corepack enable` 后可自动使用 `packageManager` 指定版本）。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

开发服务器默认监听 `0.0.0.0:5173`，在浏览器打开 `http://localhost:5173`。大厅进入后直接点「开始游戏」即可与三名本地 AI 对战；手机建议横屏使用。

本地账号联调：开发服务器把 `/api/account` 代理到 `http://127.0.0.1:5280`（即 `server/account/start-account.sh` 容器内端口，可用 `VITE_ACCOUNT_TARGET` 覆盖）。不启动账号服务时登录接口不可用；页面、声明与单机逻辑仍可查看。

操作方式：电脑端鼠标单击出牌；移动端双击出牌或上滑出牌。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 启动 Vite 开发服务器（`0.0.0.0:5173`） |
| `pnpm typecheck` | `vue-tsc --noEmit` 类型检查 |
| `pnpm test` | Vitest 单次运行 `src/` 下的单元、流程与契约测试 |
| `pnpm build` | 先类型检查，再生成生产构建到 `dist/` |
| `pnpm preview` | 预览生产构建 |

服务端测试：`node --test server/account/*.test.mjs`。提交变更前至少运行 `pnpm test` 与 `pnpm build`。

## 环境变量

- `VITE_ACCOUNT_TARGET`（可选，仅 Vite 开发服务器使用）：`/api/account` 代理目标，默认 `http://127.0.0.1:5280`。
- 账号服务容器由 `server/account/start-account.sh` 设置 `PORT=5280`、`DATA_DIR=/data`、`ACCOUNT_KEY_FILE=/run/secrets/account.key`，无需前端环境变量。前端运行时代码通过 `import.meta.env.BASE_URL` 拼接静态资源路径。

不要把密钥或密码放入前端环境变量或提交到仓库。

## 账号服务与部署

`server/account/` 是零第三方依赖的 Node HTTP 服务，提供 `/api/account/*`：

- 账号密码使用 PBKDF2 哈希；账号、会话、备份文件以 AES-256-GCM 加密落盘；加密密钥保存在数据目录之外（`account.key`，权限 600，不进 NAS 备份链）。
- 保存采用「整档快照 + `baseRev` 乐观锁」：其他设备已更新时返回 409 冲突与云端档案，由用户选择保留本机或载入云端；快照中的赛区进度（`progression`）由服务端校验/夹紧，旧账号无该字段时按吉安赛区补齐。
- `GET /api/account/leaderboard` 公开只读：返回总玩家数、近 7 天活跃人数与榜单（名次 / 用户名 / 本家角色 / 最高赛区 / 冠军数 / 胡牌数 / 局数），不含余额与底注；已关闭排行榜的账号不出现在榜单。
- 登录 / 注册 / 导入 / 读 / 写接口均有按客户端 IP 的内存限流；客户端 IP 取 `X-Real-IP`（nginx `$remote_addr` 覆盖），否则取 `X-Forwarded-For` 最后一段，不信任客户端自带的第一段。
- 容器只加入 `jianmahjong-net`、不发布宿主机端口；由 `jianmahjong-web` 的 nginx 把 `/api/account/` 反代到 `jianmahjong-account:5280`，并强制覆盖 `X-Real-IP` / `X-Forwarded-For`。

线上部署（NAS）：提交推送到 `master` 后执行：

```bash
ssh nas 'cd /srv/jianmahjong && ./rebuild.sh'
```

`rebuild.sh` 在固定 Node 镜像里用 pnpm 安装并构建，然后把 `dist/` 原子替换上线。若只改了 `server/account/*.mjs`，要把对应文件同步到 NAS 的 `/srv/jianmahjong/account/` 并 `docker restart jianmahjong-account`；账号数据在 `/srv/jianmahjong/account/data`，密钥在 `/home/user/.config/jianmahjong/account.key`（请单独备份）。

`vite.config.ts` 使用相对路径 `base: './'`，可部署到站点根路径或子目录；子目录访问需以 `/` 结尾，避免相对资源解析错位。应用没有前端路由，不需要 SPA 路由回退。

## 常见问题

### 手机一直提示切换横屏
游戏在触屏、小尺寸且竖屏的设备上启用横屏提示。点击提示可尝试进入横屏全屏；若浏览器不支持方向锁定，请手动旋转设备。

### 页面有画面但没有声音
浏览器通常要求用户先进行一次交互才能播放音频。请点击「开始游戏」，并确认界面未静音、浏览器标签页未静音，且 `public/audio/` 资源可以访问。

### 点「开始游戏」没有开新局
有未打完的存档且未破产时，点「开始游戏」会直接继续上次对局。要重新开始，请在设置里点「重置本轮进度」（作废存档并恢复起始资金）；破产状态下点「开始游戏」会恢复起始资金重新开始。

### 退出登录提示取消
本机有尚未保存到云端的改动（离线 / 保存失败），退出登录会先尝试保存；失败时会取消退出并提示原因，请在联网后点保存成功或恢复后再退出。

### 构建后静态资源返回 404
确认站点通过带尾斜杠的目录地址访问，且 Web 服务器没有重写掉构建产物的相对路径；不要直接修改 `dist/` 中的文件。

### 修改规则后测试失败
规则、计分与流程测试与实现并置在 `src/game/**`。修改规则后请同步 `RulesPanel.vue`、本 README 的规则摘要、`src/content/disclaimer.ts` 与本 README 的声明章节，再运行 `pnpm test` 与 `pnpm build`。

## 资源说明

本项目基于「莲花广麻」（作者 BestGuo2020 / 我叫人员外婆，MIT 许可）改造，原项目的 MIT 版权声明已保留在 [LICENSE](./LICENSE) 中。

示例头像由 [DiceBear Adventurer](https://www.dicebear.com/styles/adventurer/) 生成，原始设计作者为 Lisa Wischofsky，采用 CC BY 4.0 许可。其他素材版权归各自作者/项目所有。

项目代码许可见 [LICENSE](./LICENSE)。
