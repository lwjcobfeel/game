import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CLIENT_OUTDATED_RESPONSE, CLIENT_SCHEMA_VERSION, TABLE_RULES_VERSION, hashPassword, hashLegacySha256, isClientSchemaSupported,
  passwordNeedsUpgrade, verifyPasswordHash, createAccountService,
  createMemoryAccountStore, createRateLimiter, publicProfile, resolveClientIp, __test__,
} from './accountCore.mjs'

async function makeService() {
  let clock = 1_700_000_000_000
  const store = createMemoryAccountStore()
  const service = createAccountService({ store, now: () => (clock += 1000) })
  return { service, store }
}

function savedMatch(overrides = {}) {
  return {
    rulesetId: 'jianan-legacy',
    baseAmount: 1,
    round: 3,
    dealer: 2,
    honba: 1,
    scores: [1080, 900, 1100, 920],
    rivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼'],
    usedRivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉'],
    ...overrides,
  }
}

test('saveMatch keeps sanitized eliminated rival totals for season standings', async () => {
  const { service } = await makeService()
  await service.register({ username: '排名测试', password: 'abcd1234' })
  const saved = service.saveMatch('排名测试', savedMatch({
    eliminated: [
      { name: '永丰霉鱼', total: 130 },
      { name: '', total: 99 },
      { name: '青原土鸡', total: -5 },
      { name: '永丰霉鱼', total: 200 },
    ],
  }))
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.profile.savedMatch.eliminated, [
    { name: '永丰霉鱼', total: 130 },
    { name: '青原土鸡', total: -5 },
  ])
  // 旧存档没有 eliminated 字段：自动补空数组
  const old = service.saveMatch('排名测试', savedMatch())
  assert.deepEqual(old.body.profile.savedMatch.eliminated, [])
})

test('roundsPlayed and eliminated rounds are normalized and persisted; legacy snapshots fall back to round - 1', async () => {
  const { service } = await makeService()
  await service.register({ username: '场均测试', password: 'abcd1234' })
  const saved = service.saveMatch('场均测试', savedMatch({
    round: 7,
    roundsPlayed: [7, 5, 0, 2.9],
    eliminated: [
      { name: '永丰霉鱼', total: -40, balance: -60, banked: 20, rounds: 12 },
      { name: '青原土鸡', total: -5, rounds: -3 },
    ],
  }))
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.profile.savedMatch.roundsPlayed, [7, 5, 0, 2])
  assert.deepEqual(saved.body.profile.savedMatch.eliminated, [
    { name: '永丰霉鱼', total: -40, balance: -60, banked: 20, rounds: 12 },
    { name: '青原土鸡', total: -5, rounds: 0 },
  ])

  const legacy = service.saveMatch('场均测试', savedMatch({ round: 6 }))
  assert.deepEqual(legacy.body.profile.savedMatch.roundsPlayed, [5, 5, 5, 5])

  const dirty = service.saveMatch('场均测试', savedMatch({ round: 5, roundsPlayed: [4, 'bad', -3, 2.9] }))
  assert.deepEqual(dirty.body.profile.savedMatch.roundsPlayed, [4, 4, 0, 2])
})

test('savedMatch preserves rulesVersion and stamps current version when a save omits it', async () => {
  const { service } = await makeService()
  await service.register({ username: '规则版本', password: 'abcd1234' })
  const current = service.saveMatch('规则版本', savedMatch({ rulesVersion: TABLE_RULES_VERSION }))
  assert.equal(current.status, 200)
  assert.equal(current.body.profile.savedMatch.rulesVersion, TABLE_RULES_VERSION)
  // 当前协议下未带版本号的保存（如 12-26 回退窗口的旧页面）：按当前口径落档，避免升级后被误判旧档清掉
  const omitted = service.saveMatch('规则版本', savedMatch())
  assert.equal(omitted.body.profile.savedMatch.rulesVersion, TABLE_RULES_VERSION)
  // 明确写 0（旧版 v1）或非法值仍保留为 0，客户端据此提示按新口径重开
  const legacy = service.saveMatch('规则版本', savedMatch({ rulesVersion: 0 }))
  assert.equal(legacy.body.profile.savedMatch.rulesVersion, 0)
  const dirty = service.saveMatch('规则版本', savedMatch({ rulesVersion: 'bad' }))
  assert.equal(dirty.body.profile.savedMatch.rulesVersion, 0)
})

test('register creates a 1000 元 (1 元场起始资金) / 1 元底注 account with zeroed stats and hashed password', async () => {
  const { service, store } = await makeService()
  const result = await service.register({ username: ' 雀友一号 ', password: 'abcd1234' })
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  assert.deepEqual(result.body.profile, {
    username: '雀友一号',
    characterId: '',
    balance: 1000,
    baseAmount: 1,
    stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
    savedMatch: null,
    progression: {
      region: 'jian',
      season: 1,
      seeds: {},
      rivalPool: ['青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉', '新干蜜桔', '安福火腿', '永新狗肉', '井冈蜜柚', '泰和萝卜', '万安鱼头', '遂川板鸭', '横江葡萄'],
      highestRegion: 'jian',
      unlockedRegions: ['jian'],
      championships: { jian: 0, jiangxi: 0, china: 0, world: 0 },
      unlockedCharacters: ['jizhou', 'qingyuan', 'jishui', 'yongfeng', 'xiajiang', 'xingan', 'anfu', 'yongxin', 'jinggang', 'taihe', 'wanan', 'suichuan', 'hengjiang'],
      unlockFunds: 0,
      achievements: {},
      leaderboardOptOut: false,
      relegatedEver: false,
      returnedAfterRelegation: false,
      lastSeason: null,
      regionFinals: {},
    },
    createdAt: result.body.profile.createdAt,
    lastLoginAt: result.body.profile.lastLoginAt,
    updatedAt: result.body.profile.updatedAt,
    rev: 1,
    resetEpoch: 0,
  })
  const stored = store.getAccount('雀友一号')
  assert.match(stored.passwordHash, /^pbkdf2-sha256\$210000\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
  assert.equal(passwordNeedsUpgrade(stored.passwordHash), false)
  assert.notEqual(stored.passwordHash, 'abcd1234')
  assert.equal(await verifyPasswordHash('abcd1234', stored.salt, stored.passwordHash), true)
  assert.equal(await verifyPasswordHash('wrong', stored.salt, stored.passwordHash), false)
  assert.equal('passwordHash' in publicProfile(stored), false)

  // 重复 / 非法用户名 / 短密码
  assert.equal((await service.register({ username: '雀友一号', password: '5678' })).body.code, 'exists')
  assert.equal((await service.register({ username: '甲', password: '1234' })).body.code, 'invalid')
  assert.equal((await service.register({ username: '用户二', password: '123' })).body.code, 'invalid')
})

test('login distinguishes missing account from wrong password', async () => {
  const { service } = await makeService()
  await service.register({ username: '雀友一号', password: '1234' })
  const missing = await service.login({ username: '没这人', password: '1234' })
  assert.equal(missing.status, 404)
  assert.equal(missing.body.code, 'no_account')
  const wrong = await service.login({ username: '雀友一号', password: '9999' })
  assert.equal(wrong.status, 401)
  assert.equal(wrong.body.code, 'wrong_password')
  const ok = await service.login({ username: '雀友一号', password: '1234' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.profile.username, '雀友一号')
})

test('importAccount migrates legacy v1 accounts and rejects duplicates / garbage', async () => {
  const { service } = await makeService()
  const salt = 'abc123'
  const passwordHash = await hashLegacySha256('1234', salt)
  // v1 旧账号：按分累计、东风场存档 → 局数/胡数保留，其它清零，存档作废
  const v1 = {
    username: '老玩家',
    salt,
    passwordHash,
    characterId: 'qingyuan',
    stats: { rounds: 9, wins: 4, netScore: 128 },
    savedMatch: {
      rulesetId: 'jianan-legacy', matchType: 'east', round: 3, dealer: 1, honba: 0,
      scores: [2140, 1960, 2000, 1900], updatedAt: 1,
    },
    createdAt: 1,
    lastLoginAt: 2,
  }
  const imported = await service.importAccount(v1)
  assert.equal(imported.status, 200)
  assert.deepEqual(imported.body.profile.stats, { rounds: 9, wins: 4, netScore: 0, bankruptcies: 0, clears: 0 })
  assert.equal(imported.body.profile.balance, 1000)
  assert.equal(imported.body.profile.baseAmount, 1)
  assert.equal(imported.body.profile.savedMatch, null)
  // 迁移后可以直接用原密码登录
  const login = await service.login({ username: '老玩家', password: '1234' })
  assert.equal(login.status, 200)

  // 重复导入冲突
  const dup = await service.importAccount(v1)
  assert.equal(dup.status, 409)
  assert.equal(dup.body.code, 'exists')

  // 非法数据
  assert.equal((await service.importAccount({ username: '坏数据', salt: 'x', passwordHash: 'y' })).status, 400)
  assert.equal((await service.importAccount({ username: '坏数据', salt: 'x', passwordHash: 'a'.repeat(64) })).status, 200)

  // fnv 旧 hash 也能验证
  const fnvAccount = { username: '旧哈希', salt: 's1', passwordHash: 'fnv-1234567890abcdef' }
  assert.equal((await service.importAccount(fnvAccount)).status, 200)
})

test('importAccount keeps v2 progress and normalizes base amount to fixed 1 元', async () => {
  const { service } = await makeService()
  const salt = 's2'
  const passwordHash = await hashLegacySha256('1234', salt)
  const full = {
    version: 2, username: '妈妈', salt, passwordHash, characterId: 'wanan',
    balance: 1012, baseAmount: 0.5,
    stats: { rounds: 120, wins: 30, netScore: 12, bankruptcies: 1, clears: 2 },
    savedMatch: savedMatch({ baseAmount: 0.5 }),
    createdAt: 10, lastLoginAt: 20,
  }
  const ok = await service.importAccount(full)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.profile.balance, 1012)
  assert.equal(ok.body.profile.baseAmount, 1)
  assert.deepEqual(ok.body.profile.stats, { rounds: 120, wins: 30, netScore: 12, bankruptcies: 1, clears: 2 })
  assert.equal(ok.body.profile.savedMatch.baseAmount, 1)

  // 旧账号的底注字段一律归一为 1 元场，存档保留且底注记为 1
  const legacyBase = await service.importAccount({
    version: 2, username: '旧底注号', salt, passwordHash, characterId: 'anfu',
    balance: 1000, baseAmount: 10,
    stats: { rounds: 10, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
    savedMatch: savedMatch({ baseAmount: 10 }),
  })
  assert.equal(legacyBase.status, 200)
  assert.equal(legacyBase.body.profile.baseAmount, 1)
  assert.equal(legacyBase.body.profile.savedMatch.baseAmount, 1)
  assert.equal(legacyBase.body.profile.savedMatch.round, 3)
})

test('setCharacter is locked while a saved match is in progress and unlocks after bankruptcy', async () => {
  const { service } = await makeService()
  await service.register({ username: '雀友一号', password: '1234' })
  assert.equal(service.setCharacter('雀友一号', '不存在').body.code, 'invalid')
  assert.equal(service.setCharacter('雀友一号', 'qingyuan').status, 200)
  assert.equal(service.setCharacter('雀友一号', 'wanan').status, 200)
  const saved = service.saveMatch('雀友一号', savedMatch())
  assert.equal(saved.status, 200)
  const locked = service.setCharacter('雀友一号', 'jishui')
  assert.equal(locked.status, 409)
  assert.equal(locked.body.code, 'locked')
  assert.equal(service.setCharacter('雀友一号', 'wanan').status, 200)

  // 破产余额 <1 → 可以换
  service.applyRoundOutcome('雀友一号', { draw: false, winnerIndex: 1, humanDelta: -1000, balance: 0, bankrupt: true })
  assert.equal(service.setCharacter('雀友一号', 'jishui').status, 200)
})

test('starting balance fixed at 1000 in the 1 元 room: register 1000, bankruptcy restart restores 1000', async () => {
  const { service, store } = await makeService()
  await service.register({ username: '雀友二号', password: '1234' })
  assert.equal(store.getAccount('雀友二号').balance, 1000)
  assert.equal(store.getAccount('雀友二号').baseAmount, 1)

  // 打了一局余额变小：保留余额，不因固定起始资金被改回
  service.saveMatch('雀友二号', savedMatch())
  service.applyRoundOutcome('雀友二号', { draw: true, winnerIndex: null, humanDelta: 0, balance: 37, clears: 1 })
  assert.equal(store.getAccount('雀友二号').balance, 37)

  // 破产后重新开始：恢复到起始资金 1000 元（全场固定 1 元场，不再按底注重算）
  service.applyRoundOutcome('雀友二号', { draw: false, winnerIndex: 1, humanDelta: -37, balance: 0, bankrupt: true })
  const restarted = service.restart('雀友二号')
  assert.equal(restarted.status, 200)
  assert.equal(restarted.body.profile.balance, 1000)
})

test('applyRoundOutcome records rounds, wins, net score, bankruptcies and clears', async () => {
  const { service, store } = await makeService()
  await service.register({ username: '雀友一号', password: '1234' })
  service.applyRoundOutcome('雀友一号', { draw: false, winnerIndex: 0, humanDelta: 32, balance: 1032 })
  service.applyRoundOutcome('雀友一号', { draw: false, winnerIndex: 2, humanDelta: -20, balance: 1012 })
  service.applyRoundOutcome('雀友一号', { draw: true, winnerIndex: null, humanDelta: 0, balance: 1012, clears: 1 })
  const stats = store.getAccount('雀友一号').stats
  // 通关即新一轮：累计输赢清零
  assert.deepEqual(stats, { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 1 })
  assert.equal(store.getAccount('雀友一号').balance, 1012)

  // 余额 <1 自动算破产（即使没传 bankrupt）
  service.applyRoundOutcome('雀友一号', { draw: false, winnerIndex: 1, humanDelta: -1060, balance: -48 })
  assert.equal(store.getAccount('雀友一号').stats.bankruptcies, 1)
  assert.equal(store.getAccount('雀友一号').balance, -48)

  // 缺余额
  assert.equal(service.applyRoundOutcome('雀友一号', { humanDelta: 0 }).status, 400)
})

test('saveMatch validates/normalizes snapshots and clears; restart only works after bankruptcy', async () => {
  const { service, store } = await makeService()
  await service.register({ username: '雀友一号', password: '1234' })
  assert.equal(service.saveMatch('雀友一号', { rulesetId: 'jianan-legacy' }).status, 400)
  const badRival = service.saveMatch('雀友一号', savedMatch({ rivalNames: ['甲'] }))
  assert.equal(badRival.status, 400)
  // 旧版改名前的规则 id（lotus-legacy）存档仍可读入，并统一归一成 jianan-legacy
  const legacyRule = service.saveMatch('雀友一号', savedMatch({ rulesetId: 'lotus-legacy' }))
  assert.equal(legacyRule.status, 200)
  assert.equal(legacyRule.body.profile.savedMatch.rulesetId, 'jianan-legacy')
  // 全场固定 1 元场：请求里带的旧底注字段一律归一为 1
  const unlocked = service.saveMatch('雀友一号', savedMatch({ baseAmount: 10 }))
  assert.equal(unlocked.status, 200)
  assert.equal(unlocked.body.profile.savedMatch.baseAmount, 1)
  const clamped = service.saveMatch('雀友一号', savedMatch({ baseAmount: 3.5 }))
  assert.equal(clamped.body.profile.savedMatch.baseAmount, 1)

  // 没破产时不能重新开始
  assert.equal(service.restart('雀友一号').body.code, 'not_broke')

  service.applyRoundOutcome('雀友一号', { draw: false, winnerIndex: 1, humanDelta: -1000, balance: 0, bankrupt: true })
  service.applyRoundOutcome('雀友一号', { draw: true, winnerIndex: null, humanDelta: 0, balance: 0, clears: 1 })
  // 通关那一局累计输赢清零
  assert.deepEqual(store.getAccount('雀友一号').stats, { rounds: 2, wins: 0, netScore: 0, bankruptcies: 2, clears: 1 })

  const restarted = service.restart('雀友一号')
  assert.equal(restarted.status, 200)
  assert.equal(restarted.body.profile.balance, 1000)
  // 破产保留闯关进度：存档不再被清空
  assert.notEqual(restarted.body.profile.savedMatch, null)
  assert.deepEqual(restarted.body.profile.stats, { rounds: 2, wins: 0, netScore: 0, bankruptcies: 2, clears: 1 })
  assert.equal(service.restart('雀友一号').body.code, 'not_broke')

  service.saveMatch('雀友一号', savedMatch())
  const cleared = service.clearMatch('雀友一号')
  assert.equal(cleared.body.profile.savedMatch, null)
  assert.equal(service.getProfile('没这人').status, 404)
})

test('login upgrades legacy SHA-256 / fnv password hashes to PBKDF2 in place', async () => {
  const { service, store } = await makeService()
  const salt = 'legacy-salt'
  const legacyHash = await hashLegacySha256('1234', salt)
  await service.importAccount({ username: '旧密码', salt, passwordHash: legacyHash })
  assert.equal(store.getAccount('旧密码').passwordHash, legacyHash)
  assert.equal((await service.login({ username: '旧密码', password: 'wrong' })).body.code, 'wrong_password')
  assert.equal(store.getAccount('旧密码').passwordHash, legacyHash)
  const ok = await service.login({ username: '旧密码', password: '1234' })
  assert.equal(ok.status, 200)
  assert.match(store.getAccount('旧密码').passwordHash, /^pbkdf2-sha256\$210000\$/)
  assert.equal(passwordNeedsUpgrade(store.getAccount('旧密码').passwordHash), false)
  assert.equal((await service.login({ username: '旧密码', password: '1234' })).status, 200)
})

test('saveProfile writes a full snapshot with baseRev check and reports conflicts with cloud profile', async () => {
  const { service, store } = await makeService()
  const reg = await service.register({ username: '雀友二号', password: '1234' })
  const rev0 = reg.body.profile.rev
  assert.equal(rev0, 1)

  const snapshot = {
    balance: 1080, characterId: 'qingyuan', baseAmount: 1,
    stats: { rounds: 50, wins: 20, netScore: 80, bankruptcies: 0, clears: 1 },
    savedMatch: savedMatch({ baseAmount: 1 }),
  }
  // 版本不对：409 conflict，带云端当前档案
  const stale = service.saveProfile('雀友二号', rev0 - 1, snapshot)
  assert.equal(stale.status, 409)
  assert.equal(stale.body.code, 'conflict')
  assert.equal(stale.body.profile.username, '雀友二号')
  assert.equal(stale.body.profile.rev, rev0)

  const saved = service.saveProfile('雀友二号', rev0, snapshot)
  assert.equal(saved.status, 200)
  assert.equal(saved.body.profile.rev, rev0 + 1)
  assert.equal(store.getAccount('雀友二号').balance, 1080)
  assert.deepEqual(store.getAccount('雀友二号').stats, snapshot.stats)
  assert.equal(store.getAccount('雀友二号').savedMatch.round, 3)

  // 另一台设备还用旧 rev 保存 → 冲突，不会覆盖已保存的 1080
  const second = service.saveProfile('雀友二号', rev0, { ...snapshot, balance: 900 })
  assert.equal(second.status, 409)
  assert.equal(second.body.code, 'conflict')
  assert.equal(second.body.profile.balance, 1080)
  assert.equal(store.getAccount('雀友二号').balance, 1080)

  // 全场固定 1 元场：旧底注一律归一为 1，存档底注跟随账号底注
  const clamped = service.saveProfile('雀友二号', rev0 + 1, {
    ...snapshot,
    baseAmount: 10,
    stats: { ...snapshot.stats, clears: 0 },
    savedMatch: savedMatch({ baseAmount: 10 }),
  })
  assert.equal(clamped.status, 200)
  assert.equal(clamped.body.profile.baseAmount, 1)
  assert.equal(clamped.body.profile.savedMatch.baseAmount, 1)

  // 非法快照
  assert.equal(service.saveProfile('雀友二号', clamped.body.profile.rev, { balance: 'x' }).status, 400)
  assert.equal(service.saveProfile('雀友二号', clamped.body.profile.rev, { balance: 1, characterId: 'nope' }).status, 400)

  // 对局中不能借整档保存换角色
  const midGame = service.saveProfile('雀友二号', clamped.body.profile.rev, {
    balance: 1000, characterId: 'wanan', baseAmount: 1,
    stats: snapshot.stats, savedMatch: savedMatch({ baseAmount: 1 }),
  })
  assert.equal(midGame.status, 409)
  assert.equal(midGame.body.code, 'locked')
})

test('publicProfile exposes resetEpoch and saves never clear it', async () => {
  const { service, store } = await makeService()
  const reg = await service.register({ username: '重置号', password: '1234' })
  assert.equal(reg.body.profile.resetEpoch, 0)
  // 模拟运维重置账号：resetEpoch+1、rev 前进
  const reset = { ...store.getAccount('重置号'), resetEpoch: 2, rev: 5 }
  store.putAccount(reset)
  const stale = service.saveProfile('重置号', 1, {
    balance: 1000, characterId: '', baseAmount: 1,
    stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 }, savedMatch: null,
  })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.profile.resetEpoch, 2)
  const saved = service.saveProfile('重置号', 5, {
    balance: 940, characterId: '', baseAmount: 1,
    stats: { rounds: 1, wins: 0, netScore: -60, bankruptcies: 0, clears: 0 }, savedMatch: null,
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.profile.resetEpoch, 2)
  assert.equal(store.getAccount('重置号').resetEpoch, 2)
  assert.equal(store.getAccount('重置号').balance, 940)
})

test('rate limiter blocks after max calls in the window and resets after the window', () => {
  let clock = 1_000
  const limiter = createRateLimiter({ windowMs: 10_000, max: 3, now: () => clock })
  assert.equal(limiter.consume('ip-a').allowed, true)
  assert.equal(limiter.consume('ip-a').allowed, true)
  assert.equal(limiter.consume('ip-a').allowed, true)
  const blocked = limiter.consume('ip-a')
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.retryAfterSec, 10)
  assert.equal(limiter.consume('ip-b').allowed, true)
  clock += 10_000
  assert.equal(limiter.consume('ip-a').allowed, true)
  limiter.reset('ip-a')
  assert.equal(limiter.consume('ip-a').allowed, true)
})

test('rate limit client IP prefers X-Real-IP and only trusts the last X-Forwarded-For hop', () => {
  assert.equal(resolveClientIp({ 'x-real-ip': ' 203.0.113.9 ' }, '127.0.0.1'), '203.0.113.9')
  // 客户端伪造的第一段不可信：只取 nginx 追加的最后一段
  assert.equal(resolveClientIp({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }, '127.0.0.1'), '203.0.113.9')
  // X-Real-IP 存在时忽略 X-Forwarded-For 的任何值
  assert.equal(resolveClientIp({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '1.2.3.4' }, '127.0.0.1'), '198.51.100.7')
  assert.equal(resolveClientIp({}, '127.0.0.1'), '127.0.0.1')
  assert.equal(resolveClientIp({}, undefined), 'unknown')
})

test('legacy accounts without progression get 吉安 default (clears → 吉安冠军) and old saves keep progression on save', async () => {
  const { service, store } = await makeService()
  const salt = 's4'
  const passwordHash = await hashLegacySha256('1234', salt)
  const legacy = {
    version: 2, username: '老赛区', salt, passwordHash, characterId: 'wanan',
    balance: 1000, baseAmount: 1,
    stats: { rounds: 30, wins: 10, netScore: 0, bankruptcies: 0, clears: 3 },
    savedMatch: null,
  }
  const imported = await service.importAccount(legacy)
  assert.equal(imported.status, 200)
  const p = imported.body.profile.progression
  assert.equal(p.region, 'jian')
  assert.equal(p.highestRegion, 'jian')
  assert.equal(p.championships.jian, 3)
  assert.equal(p.rivalPool.length, 12)
  assert.equal(p.rivalPool.includes('万安鱼头'), false) // 本家不在对手池里
  assert.equal(p.unlockedCharacters.includes('wanan'), true)

  // 先推进到江西并解锁南昌拌粉
  const rev = imported.body.profile.rev
  const advanced = {
    region: 'jiangxi', season: 2,
    seeds: { jiangxi: 'qingyuan' },
    rivalPool: ['南昌拌粉', '九江茶饼', '景德镇冷粉', '萍乡莲花血鸭', '新余麻辣鸭三件', '鹰潭天师板栗', '赣南脐橙', '宜春松花皮蛋', '抚州南丰蜜桔', '上饶弋阳年糕', '泰和萝卜'],
    highestRegion: 'jiangxi', unlockedRegions: ['jian', 'jiangxi'],
    championships: { jian: 1, jiangxi: 0, china: 0, world: 0 },
    unlockedCharacters: ['jizhou', 'jx-nanchang', 'qingyuan'],
    achievements: { 'first-promotion': 1 },
    leaderboardOptOut: false, relegatedEver: false, returnedAfterRelegation: false,
  }
  const saved = service.saveProfile('老赛区', rev, {
    balance: 800, characterId: 'jx-nanchang', baseAmount: 1,
    stats: legacy.stats, savedMatch: null, progression: advanced,
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.profile.progression.region, 'jiangxi')
  assert.equal(saved.body.profile.progression.unlockedCharacters.includes('jx-nanchang'), true)
  assert.deepEqual(store.getAccount('老赛区').progression.championships, { jian: 1, jiangxi: 0, china: 0, world: 0 })
  // 吉安角色始终保留（初始 13 个）
  assert.equal(store.getAccount('老赛区').progression.unlockedCharacters.filter((id) => id === 'jishui').length, 1)

  // 旧客户端（快照不带 progression）保存：保留云端已有赛区进度，不被打回吉安
  const legacySave = service.saveProfile('老赛区', saved.body.profile.rev, {
    balance: 1200, characterId: 'wanan', baseAmount: 1,
    stats: legacy.stats, savedMatch: null,
  })
  assert.equal(legacySave.status, 200)
  assert.equal(legacySave.body.profile.progression.region, 'jiangxi')
  assert.equal(legacySave.body.profile.progression.highestRegion, 'jiangxi')
})

test('progression snapshot is sanitized: unknown ids dropped, locked character rejected, bad pool rebuilt', async () => {
  const { service } = await makeService()
  const reg = await service.register({ username: '校验号', password: '1234' })
  const rev = reg.body.profile.rev
  const base = {
    balance: 500, characterId: '', baseAmount: 1,
    stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
    savedMatch: null,
  }
  // 还没到江西就想选南昌拌粉 → 拒绝
  const lockedChar = service.saveProfile('校验号', rev, {
    ...base, characterId: 'jx-nanchang',
    progression: { region: 'jian', rivalPool: [], unlockedCharacters: ['jx-nanchang'] },
  })
  assert.equal(lockedChar.status, 400)

  // 非法字段被夹紧/重建
  const raw = service.saveProfile('校验号', rev, {
    ...base,
    progression: {
      region: 'china',
      season: -5,
      seeds: { china: '不存在', world: 123 },
      rivalPool: ['南昌拌粉', '不存在的人'],
      highestRegion: 'world',
      unlockedRegions: ['jian', 'mars'],
      championships: { jian: -2, jiangxi: 'x', china: 4.8, world: 1e99 },
      unlockedCharacters: ['nope', 'jx-nanchang', 'w-japan', 'qingyuan'],
      unlockFunds: -5.7,
      achievements: { ok: true, 'first-win': 123, 'bad id!': 1 },
      leaderboardOptOut: 'yes',
    },
  })
  assert.equal(raw.status, 200)
  const p = raw.body.profile.progression
  assert.equal(p.region, 'china')
  assert.equal(p.highestRegion, 'world') // 最高赛区不低于当前赛区
  assert.deepEqual(p.unlockedRegions, ['jian', 'jiangxi', 'china', 'world']) // 按最高赛区补齐
  assert.equal(p.season, 1)
  assert.equal(p.championships.jian, 0)
  assert.equal(p.championships.jiangxi, 0)
  assert.equal(p.championships.china, 4)
  assert.equal(p.championships.world, 100000)
  assert.equal(p.rivalPool.length, 11) // 非法池重建
  assert.equal(new Set(p.rivalPool).size, 11)
  assert.equal(p.rivalPool.every((name) => typeof name === 'string'), true)
  assert.equal(typeof p.seeds.china, 'string') // 当前赛区缺种子 → 按下级最高档补一个
  assert.equal(p.seeds.world, undefined)
  // 到达过全国/世界后，对应赛区角色可解锁；吉安排除重复；未知忽略
  assert.deepEqual([...p.unlockedCharacters].sort(), [...new Set(['jizhou', 'qingyuan', 'jishui', 'yongfeng', 'xiajiang', 'xingan', 'anfu', 'yongxin', 'jinggang', 'taihe', 'wanan', 'suichuan', 'hengjiang', 'jx-nanchang', 'w-japan'])].sort())
  assert.deepEqual(Object.keys(p.achievements), ['first-win'])
  assert.equal(p.leaderboardOptOut, false)
  assert.equal(p.relegatedEver, false)
  assert.equal(p.unlockFunds, 0)
})

test('unlockFunds (角色解锁金) defaults to 0, persists, and clamps invalid values', async () => {
  const { service } = await makeService()
  const reg = await service.register({ username: '解锁金账户', password: '1234' })
  const base = reg.body.profile
  assert.equal(base.progression.unlockFunds, 0)
  const snapshot = (unlockFunds) => ({
    balance: 1000, characterId: '', baseAmount: 1, stats: base.stats, savedMatch: null,
    progression: { ...base.progression, unlockFunds },
  })
  const saved = service.saveProfile('解锁金账户', base.rev, snapshot(321.9))
  assert.equal(saved.status, 200)
  assert.equal(saved.body.profile.progression.unlockFunds, 321)

  const clamp0 = service.saveProfile('解锁金账户', saved.body.profile.rev, snapshot(-5))
  assert.equal(clamp0.status, 200)
  assert.equal(clamp0.body.profile.progression.unlockFunds, 0)

  const bad = service.saveProfile('解锁金账户', clamp0.body.profile.rev, snapshot('abc'))
  assert.equal(bad.status, 200)
  assert.equal(bad.body.profile.progression.unlockFunds, 0)

  const huge = service.saveProfile('解锁金账户', bad.body.profile.rev, snapshot(1e15))
  assert.equal(huge.status, 200)
  assert.equal(huge.body.profile.progression.unlockFunds, 1000000000)
})

test('setCharacter rejects locked characters and accepts unlocked ones; leaderboard ranks and honors opt-out', async () => {
  const { service, store } = await makeService()
  await service.register({ username: '甲玩家', password: '1234' })
  await service.register({ username: '乙玩家', password: '1234' })
  await service.register({ username: '丙玩家', password: '1234' })
  // 未解锁角色不能选
  const locked = service.setCharacter('甲玩家', 'jx-nanchang')
  assert.equal(locked.status, 403)
  assert.equal(locked.body.code, 'locked')
  assert.equal(service.setCharacter('甲玩家', 'qingyuan').status, 200)

  // 甲晋升全国并解锁两个角色；乙留吉安但拿过 2 次吉安冠军；丙在江西但退出排行榜
  const prog = (name, overrides) => {
    const acc = store.getAccount(name)
    return {
      balance: 500, characterId: acc.characterId, baseAmount: 1, stats: acc.stats,
      savedMatch: null,
      progression: {
        region: 'jian', season: 1, seeds: {}, rivalPool: [], highestRegion: 'jian',
        unlockedRegions: ['jian'], championships: { jian: 0, jiangxi: 0, china: 0, world: 0 },
        unlockedCharacters: [], achievements: {}, leaderboardOptOut: false,
        relegatedEver: false, returnedAfterRelegation: false, ...overrides,
      },
    }
  }
  let a = store.getAccount('甲玩家')
  let saved = service.saveProfile('甲玩家', a.rev, prog('甲玩家', {
    region: 'china', highestRegion: 'china', unlockedRegions: ['jian', 'jiangxi', 'china'],
    championships: { jian: 1, jiangxi: 1, china: 0, world: 0 },
    stats: { rounds: 40, wins: 15, netScore: 0, bankruptcies: 0, clears: 2 },
    unlockedCharacters: ['jx-nanchang'],
  }))
  assert.equal(saved.status, 200)
  assert.equal(service.setCharacter('甲玩家', 'jx-nanchang').status, 200)

  a = store.getAccount('乙玩家')
  service.saveProfile('乙玩家', a.rev, prog('乙玩家', {
    championships: { jian: 3, jiangxi: 0, china: 0, world: 0 },
    stats: { rounds: 30, wins: 12, netScore: 0, bankruptcies: 0, clears: 3 },
  }))

  await service.register({ username: '丁玩家', password: '1234' })
  a = store.getAccount('丁玩家')
  service.saveProfile('丁玩家', a.rev, prog('丁玩家', {
    region: 'jiangxi', highestRegion: 'jiangxi', unlockedRegions: ['jian', 'jiangxi'],
    championships: { jian: 0, jiangxi: 0, china: 0, world: 0 },
    stats: { rounds: 10, wins: 4, netScore: 0, bankruptcies: 0, clears: 0 },
    leaderboardOptOut: true,
  }))

  const board = service.getLeaderboard()
  assert.equal(board.status, 200)
  assert.equal(board.body.ok, true)
  assert.equal(board.body.totalPlayers, 4)
  assert.equal(board.body.activePlayers, 4)
  assert.equal(board.body.rankedPlayers, 3)
  assert.deepEqual(board.body.entries.map((e) => [e.rank, e.username, e.highestRegion]), [
    [1, '甲玩家', 'china'],
    [2, '乙玩家', 'jian'],
    [3, '丙玩家', 'jian'],
  ])
  // 乙 3 冠但只到吉安，排在到过全国的甲后面；丙局数胜局都低排最后
  assert.equal(board.body.entries[0].championships, 2)
  assert.equal(board.body.entries[0].characterId, 'jx-nanchang')
  assert.equal('balance' in board.body.entries[0], false)
  assert.equal('baseAmount' in board.body.entries[0], false)
  assert.equal(board.body.entries.some((e) => e.username === '丁玩家'), false)
})

test('saving a replayed lower region keeps region below highestRegion and rebuilds its pool', async () => {
  const { service, store } = await makeService()
  await service.register({ username: '回炉号', password: '1234' })
  assert.equal(service.setCharacter('回炉号', 'qingyuan').status, 200)
  const acc = store.getAccount('回炉号')
  const saved = service.saveProfile('回炉号', acc.rev, {
    balance: 500, characterId: 'qingyuan', baseAmount: 1,
    stats: { rounds: 12, wins: 5, netScore: 0, bankruptcies: 0, clears: 4 },
    savedMatch: null,
    progression: {
      region: 'jian', season: 7,
      seeds: { jiangxi: 'jizhou', china: 'jx-nanchang', world: 'cn-beijing' },
      rivalPool: [],
      highestRegion: 'world', unlockedRegions: ['jian', 'jiangxi', 'china', 'world'],
      championships: { jian: 2, jiangxi: 1, china: 1, world: 1 },
      unlockedCharacters: ['jx-nanchang', 'cn-beijing', 'w-japan'],
      achievements: { 'champion-world': 1 }, leaderboardOptOut: false,
      relegatedEver: false, returnedAfterRelegation: false,
    },
  })
  assert.equal(saved.status, 200)
  const p = saved.body.profile.progression
  assert.equal(p.region, 'jian')
  assert.equal(p.season, 7)
  assert.equal(p.highestRegion, 'world')
  assert.deepEqual(p.unlockedRegions, ['jian', 'jiangxi', 'china', 'world'])
  assert.equal(p.rivalPool.length, 12)
  assert.equal(p.rivalPool.includes('青原土鸡'), false) // 本家不在对手池
  assert.equal(p.rivalPool.includes('吉州薄酥'), true)
  assert.equal(p.championships.world, 1)
  assert.equal(p.returnedAfterRelegation, false)
})

test('client schema gate: only current (or newer) protocol versions may write', () => {
  assert.equal(CLIENT_SCHEMA_VERSION, 6)
  assert.equal(isClientSchemaSupported({ clientSchema: CLIENT_SCHEMA_VERSION }), true)
  assert.equal(isClientSchemaSupported({ clientSchema: CLIENT_SCHEMA_VERSION + 1 }), true)
  assert.equal(isClientSchemaSupported({ clientSchema: 2 }), false)
  assert.equal(isClientSchemaSupported({}), false)
  assert.equal(isClientSchemaSupported(null), false)
  assert.equal(CLIENT_OUTDATED_RESPONSE.status, 426)
  assert.equal(CLIENT_OUTDATED_RESPONSE.body.code, 'client_outdated')
})

test('saveMatch preserves valid handSeed/handSnapshot for mid-hand resume and drops malformed ones', async () => {
  const { service } = await makeService()
  await service.register({ username: '续玩测试', password: 'abcd1234' })
  const wall = Array.from({ length: 136 }, (_, i) => `m${(i % 9) + 1}`)
  const handSeed = { initialWall: wall, openingDice: [3, 4], openingSecondDice: [1, 2] }
  const handSnapshot = {
    version: 1,
    state: {
      round: 3,
      dealer: 2,
      wall: ['p1', 'p2', 'p3'],
      players: [{ name: '我', hand: ['m1'] }, { name: '甲', hand: [] }, { name: '乙', hand: [] }, { name: '丙', hand: [] }],
    },
    resume: { kind: 'turn', playerIndex: 1, turnOptions: { canWin: false }, kongDrawIndex: -1 },
  }
  const saved = service.saveMatch('续玩测试', savedMatch({ handSeed, handSnapshot }))
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.profile.savedMatch.handSeed, handSeed)
  assert.deepEqual(saved.body.profile.savedMatch.handSnapshot, handSnapshot)

  // 没有种子/快照的旧存档不产生冗余字段
  const plain = service.saveMatch('续玩测试', savedMatch())
  assert.equal('handSeed' in plain.body.profile.savedMatch, false)
  assert.equal('handSnapshot' in plain.body.profile.savedMatch, false)

  // 非法种子：墙长度不对 / 骰点超界 → 丢弃种子，其余存档保留
  const badWall = service.saveMatch('续玩测试', savedMatch({ handSeed: { ...handSeed, initialWall: wall.slice(0, 135) } }))
  assert.equal(badWall.status, 200)
  assert.equal('handSeed' in badWall.body.profile.savedMatch, false)
  const badDice = service.saveMatch('续玩测试', savedMatch({ handSeed: { ...handSeed, openingDice: [0, 7] } }))
  assert.equal(badDice.status, 200)
  assert.equal('handSeed' in badDice.body.profile.savedMatch, false)

  // 非法快照：版本 / resume / 玩家数 / 墙长度 / 体积超限 → 丢弃快照
  const badSnapshots = [
    { ...handSnapshot, version: 2 },
    { ...handSnapshot, resume: { kind: 'oops' } },
    { ...handSnapshot, state: { ...handSnapshot.state, players: handSnapshot.state.players.slice(0, 3) } },
    { ...handSnapshot, state: { ...handSnapshot.state, wall: Array(137).fill('m1') } },
    { ...handSnapshot, state: { ...handSnapshot.state, padding: 'x'.repeat(61000) } },
  ]
  for (const bad of badSnapshots) {
    const res = service.saveMatch('续玩测试', savedMatch({ handSeed, handSnapshot: bad }))
    assert.equal(res.status, 200)
    assert.equal('handSnapshot' in res.body.profile.savedMatch, false)
    assert.deepEqual(res.body.profile.savedMatch.handSeed, handSeed)
  }
})

test('eliminated detail is kept; legacy snapshots cannot downgrade or drop verified elimination records', async () => {
  const { service } = await makeService()
  await service.register({ username: '明细哨兵', password: 'abcd1234' })
  const saved = service.saveMatch('明细哨兵', savedMatch({
    round: 19,
    usedRivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉', '新干蜜桔'],
    rivalNames: ['青原土鸡', '峡江米粉', '新干蜜桔'],
    eliminated: [
      { name: '永丰霉鱼', total: 0, balance: -17, banked: 0 },
      { name: '吉水腐竹', total: 999, balance: -4, banked: 0 },
    ],
  }))
  assert.deepEqual(saved.body.profile.savedMatch.eliminated, [
    { name: '永丰霉鱼', total: -17, balance: -17, banked: 0 },
    { name: '吉水腐竹', total: -4, balance: -4, banked: 0 },
  ])

  // 旧本机缓存/旧页面的快照：只剩旧口径 total 0，且少了永丰霉鱼；合并时用已有明细补回，不允许覆盖。
  const legacyIncoming = saved.body.profile.savedMatch
  const merged = __test__.mergeEliminatedRivals(legacyIncoming, {
    ...legacyIncoming,
    round: 20,
    eliminated: [
      { name: '吉水腐竹', total: 0 },
      { name: '峡江米粉', total: -3, balance: -3, banked: 0 },
    ],
  })
  assert.deepEqual(merged, [
    { name: '吉水腐竹', total: -4, balance: -4, banked: 0 },
    { name: '峡江米粉', total: -3, balance: -3, banked: 0 },
    { name: '永丰霉鱼', total: -17, balance: -17, banked: 0 },
  ])

  // 新赛季（轮次回退 / 已上场名单重置）不合并旧赛季的淘汰明细。
  assert.deepEqual(
    __test__.mergeEliminatedRivals(legacyIncoming, { ...legacyIncoming, round: 1, usedRivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼'], eliminated: [] }),
    [],
  )

  // 已有明细缺少出场局数时，允许新快照补上 rounds；旧快照没有 rounds 时保留已有明细。
  const priorWithRounds = {
    ...legacyIncoming,
    eliminated: [
      { name: '永丰霉鱼', total: -17, balance: -17, banked: 0, rounds: 9 },
      { name: '吉水腐竹', total: -4, balance: -4, banked: 0 },
    ],
  }
  const mergedWithRounds = __test__.mergeEliminatedRivals(priorWithRounds, {
    ...priorWithRounds,
    eliminated: [
      { name: '永丰霉鱼', total: 0 },
      { name: '吉水腐竹', total: 0, rounds: 6 },
    ],
  })
  assert.deepEqual(mergedWithRounds, [
    { name: '永丰霉鱼', total: -17, balance: -17, banked: 0, rounds: 9 },
    { name: '吉水腐竹', total: -4, balance: -4, banked: 0, rounds: 6 },
  ])
})

test('lastSeason final standings snapshot is sanitized, persisted with progression, and invalid snapshots become null', async () => {
  const { service, store } = await makeService()
  const reg = await service.register({ username: '赛季快照', password: 'abcd1234' })
  const base = reg.body.profile
  const snapshot = {
    region: 'jian',
    season: 1,
    nextRegion: 'jiangxi',
    transition: 'promoted',
    humanRank: 1,
    champion: true,
    at: 1700000000123,
    extra: 'drop-me',
    standings: [
      { rank: 1, name: '吉州薄酥', isHuman: true, state: 'finalist', balance: 1200, banked: 0, total: 1200, rounds: 10, averageNet: 20, inPromotionZone: true, extra: 'drop' },
      { rank: 2, name: '青原土鸡', isHuman: false, state: 'finalist', balance: 1000, banked: 100, total: 1100, rounds: 10, averageNet: 10, inPromotionZone: false },
      { rank: 5, name: '峡江米粉', isHuman: false, state: 'defeated', balance: -50, banked: 0, total: -50, rounds: 4, averageNet: -262.5, inPromotionZone: true },
      { rank: 9, name: '青原土鸡', isHuman: false, state: 'finalist', balance: 1, banked: 0, total: 1, rounds: 1, averageNet: 1 },
      { rank: 1, name: '不存在的人', isHuman: false, state: 'finalist', balance: 1, banked: 0, total: 1, rounds: 1, averageNet: 1 },
    ],
  }
  const saved = service.saveProfile('赛季快照', base.rev, {
    balance: 1000, characterId: 'jizhou', baseAmount: 1, stats: base.stats, savedMatch: null,
    progression: {
      ...base.progression,
      region: 'jiangxi', season: 2, highestRegion: 'jiangxi', unlockedRegions: ['jian', 'jiangxi'],
      rivalPool: ['南昌拌粉', '九江茶饼', '景德镇冷粉', '萍乡莲花血鸭', '新余麻辣鸭三件', '鹰潭天师板栗', '赣南脐橙', '宜春松花皮蛋', '抚州南丰蜜桔', '上饶弋阳年糕', '青原土鸡'],
      lastSeason: snapshot,
    },
  })
  assert.equal(saved.status, 200)
  const last = saved.body.profile.progression.lastSeason
  assert.equal(last.region, 'jian')
  assert.equal(last.season, 1)
  assert.equal(last.nextRegion, 'jiangxi')
  assert.equal(last.transition, 'promoted')
  assert.equal(last.humanRank, 1)
  assert.equal(last.champion, true)
  assert.equal(last.at, 1700000000123)
  assert.equal('extra' in last, false)
  assert.deepEqual(last.standings.map((row) => [row.rank, row.name, row.state, row.inPromotionZone]), [
    [1, '吉州薄酥', 'finalist', true],
    [2, '青原土鸡', 'finalist', true],
    [5, '峡江米粉', 'defeated', false],
  ])
  assert.equal('extra' in last.standings[0], false)
  assert.equal(store.getAccount('赛季快照').progression.lastSeason.standings.length, 3)

  // 再保存一次：非法快照被丢弃为 null，不影响其它进度
  const savedBad = service.saveProfile('赛季快照', saved.body.profile.rev, {
    balance: 1000, characterId: 'jizhou', baseAmount: 1, stats: saved.body.profile.stats, savedMatch: null,
    progression: { ...saved.body.profile.progression, lastSeason: { ...snapshot, humanRank: 9 } },
  })
  assert.equal(savedBad.status, 200)
  assert.equal(savedBad.body.profile.progression.lastSeason, null)
  assert.equal(savedBad.body.profile.progression.region, 'jiangxi')
})


test('regionFinals stores the latest final snapshot per region, drops mismatched keys, and migrates legacy lastSeason', async () => {
  const { service, store } = await makeService()
  const reg = await service.register({ username: '四区决赛', password: 'abcd1234' })
  const base = reg.body.profile
  const makeSnap = (region, overrides = {}) => ({
    region,
    season: 1,
    nextRegion: region === 'jian' ? 'jiangxi' : 'china',
    transition: 'promoted',
    humanRank: 1,
    champion: true,
    at: 1700000000000,
    standings: [
      { rank: 1, name: '吉州薄酥', isHuman: true, state: 'finalist', balance: 1200, banked: 0, total: 1200, rounds: 10, averageNet: 20, inPromotionZone: true },
      { rank: 2, name: '青原土鸡', isHuman: false, state: 'finalist', balance: 1000, banked: 100, total: 1100, rounds: 10, averageNet: 10, inPromotionZone: true },
    ],
    ...overrides,
  })
  const jian = makeSnap('jian')
  const jiangxi = makeSnap('jiangxi', { season: 1, humanRank: 2, champion: false, at: 1700000001000 })
  const profileBase = {
    balance: 1000, characterId: 'jizhou', baseAmount: 1, stats: base.stats, savedMatch: null,
  }
  const first = service.saveProfile('四区决赛', base.rev, {
    ...profileBase,
    progression: {
      ...base.progression,
      regionFinals: {
        jian,
        // 键与快照 region 不一致 → 忽略
        jiangxi: { ...jian, region: 'jian' },
        world: { ...jian, humanRank: 9 },
      },
      lastSeason: jian,
    },
  })
  assert.equal(first.status, 200)
  assert.deepEqual(Object.keys(first.body.profile.progression.regionFinals), ['jian'])
  assert.equal(first.body.profile.progression.regionFinals.jian.season, 1)
  assert.equal(store.getAccount('四区决赛').progression.regionFinals.jian.region, 'jian')

  // 两个赛区都保留；重复完赛（同一赛区新赛季）覆盖为最新
  const second = service.saveProfile('四区决赛', first.body.profile.rev, {
    ...profileBase,
    progression: {
      ...first.body.profile.progression,
      regionFinals: {
        ...first.body.profile.progression.regionFinals,
        jian: { ...jian, season: 2, humanRank: 2, champion: false, at: 1700000002000 },
        jiangxi,
      },
      lastSeason: { ...jian, season: 2, humanRank: 2, champion: false, at: 1700000002000 },
    },
  })
  assert.equal(second.status, 200)
  const finals = second.body.profile.progression.regionFinals
  assert.deepEqual(Object.keys(finals), ['jian', 'jiangxi'])
  assert.equal(finals.jian.season, 2)
  assert.equal(finals.jian.humanRank, 2)
  assert.equal(finals.jiangxi.season, 1)
  assert.equal(finals.jiangxi.humanRank, 2)
  assert.equal(second.body.profile.progression.lastSeason.region, 'jian')

  // 旧客户端只带 lastSeason、不带 regionFinals：保存时自动迁移进 regionFinals
  const legacy = service.saveProfile('四区决赛', second.body.profile.rev, {
    ...profileBase,
    progression: {
      ...second.body.profile.progression,
      regionFinals: undefined,
      lastSeason: jiangxi,
    },
  })
  assert.equal(legacy.status, 200)
  assert.deepEqual(Object.keys(legacy.body.profile.progression.regionFinals), ['jiangxi'])
  assert.equal(legacy.body.profile.progression.regionFinals.jiangxi.at, 1700000001000)
})

test('legacy national character names are canonicalized to place-prefixed names when saving', async () => {
  const { service } = await makeService()
  const reg = await service.register({ username: '旧国名迁移', password: 'abcd1234' })
  const base = reg.body.profile
  const oldPool = [
    '驴肉火烧', '刀削面', '烤全羊', '老边饺子', '延边冷面', '锅包肉',
    '生煎包', '大闸蟹', '西湖醋鱼', '臭鳜鱼', '佛跳墙',
  ]
  const snap = {
    region: 'china',
    season: 1,
    nextRegion: 'world',
    transition: 'promoted',
    humanRank: 1,
    champion: true,
    at: 1700000000000,
    standings: [
      { rank: 1, name: '吉州薄酥', isHuman: true, state: 'finalist', balance: 1200, banked: 0, total: 1200, rounds: 10, averageNet: 20 },
      { rank: 2, name: '老边饺子', isHuman: false, state: 'finalist', balance: 1000, banked: 100, total: 1100, rounds: 10, averageNet: 10 },
    ],
  }
  const saved = service.saveProfile('旧国名迁移', base.rev, {
    balance: 1000,
    characterId: 'jizhou',
    baseAmount: 1,
    stats: base.stats,
    savedMatch: null,
    progression: {
      ...base.progression,
      region: 'china',
      highestRegion: 'china',
      unlockedRegions: ['jian', 'jiangxi', 'china'],
      unlockedCharacters: [...base.progression.unlockedCharacters, 'cn-beijing'],
      seeds: { ...base.progression.seeds, china: 'jx-nanchang' },
      rivalPool: oldPool,
      lastSeason: snap,
      regionFinals: { china: snap },
    },
  })
  assert.equal(saved.status, 200)
  const progression = saved.body.profile.progression
  assert.deepEqual(progression.rivalPool, [
    '河北驴肉火烧', '山西刀削面', '内蒙古烤全羊', '辽宁老边饺子', '吉林延边冷面', '黑龙江锅包肉',
    '上海生煎包', '江苏大闸蟹', '浙江西湖醋鱼', '安徽臭鳜鱼', '福建佛跳墙',
  ])
  assert.deepEqual(progression.lastSeason.standings.map((row) => row.name), ['吉州薄酥', '辽宁老边饺子'])
  assert.deepEqual(progression.regionFinals.china.standings.map((row) => row.name), ['吉州薄酥', '辽宁老边饺子'])
})
