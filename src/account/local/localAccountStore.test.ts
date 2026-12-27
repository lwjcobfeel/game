import { describe, expect, it } from 'vitest'
import type { RoundResult } from '../../game/core/contracts/gamePort'
import type {
  CloudAccountApi, CloudAccountResult, CloudSaveSnapshot,
} from '../cloud/cloudAccountApi'
import {
  createLocalAccountStore, type LocalAccountProfile, type LocalAccountStats, type LocalStorageLike,
  type LocalAccountStore, type SavedLocalMatch,
} from './localAccountStore'
import { defaultProgression, type RegionProgression } from '../../game/core/local/regionProgression'
import { TABLE_RULES_VERSION, isSavedMatchRulesOutdated } from '../../game/core/rules/rulesVersion'

function memoryStorage(): LocalStorageLike & { dump(): Record<string, string> } {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: (key) => { data.delete(key) },
    dump: () => Object.fromEntries(data),
  }
}

function round(overrides: Partial<RoundResult> = {}): RoundResult {
  return {
    winnerIndex: 0,
    draw: false,
    scoreChanges: [
      { playerIndex: 0, name: '我', avatar: '', score: 1032, delta: 32 },
      { playerIndex: 1, name: '甲', avatar: '', score: 988, delta: -12 },
    ],
    ...overrides,
  }
}

function savedMatch(overrides: Partial<Omit<SavedLocalMatch, 'updatedAt'>> = {}): Omit<SavedLocalMatch, 'updatedAt'> {
  return {
    rulesetId: 'jianan-legacy',
    baseAmount: 1,
    round: 3,
    dealer: 2,
    honba: 1,
    scores: [1080, 900, 1100, 920],
    banked: [0, 0, 0, 0],
    rivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼'],
    usedRivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉'],
    ...overrides,
  }
}

async function legacyPasswordHash(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

interface FakeAccount extends Omit<LocalAccountProfile, 'progression'> {
  progression?: RegionProgression
  salt: string
  passwordHash: string
}

/** 模拟 NAS 上的账号服务：内存账号表 + token 会话 + rev 版本校验，可整体切离线。 */
function createFakeCloudApi() {
  const accounts = new Map<string, FakeAccount>()
  const sessions = new Map<string, string>()
  let tokenSeq = 0
  let offline = false

  const NETWORK: CloudAccountResult = { ok: false, code: 'network', error: '连不上账号服务器，请检查网络后重试' }
  const profileOf = (account: FakeAccount): LocalAccountProfile => {
    const { salt: _salt, passwordHash: _hash, progression, ...profile } = structuredClone(account)
    return {
      ...profile,
      progression: progression ?? defaultProgression(profile.characterId || ''),
      rev: account.rev ?? 1,
    }
  }
  const ok = (account: FakeAccount, token?: string): CloudAccountResult => ({
    ok: true, profile: profileOf(account), ...(token ? { token } : {}),
  })
  const fail = (code: string, error: string, profile?: LocalAccountProfile): CloudAccountResult => (
    profile ? { ok: false, code, error, profile } : { ok: false, code, error }
  )
  const isError = (value: FakeAccount | CloudAccountResult): value is CloudAccountResult => 'ok' in value
  const issue = (username: string) => {
    tokenSeq += 1
    const token = `tok${tokenSeq}`
    sessions.set(token, username)
    return token
  }
  const auth = (token: string): FakeAccount | CloudAccountResult => {
    const username = sessions.get(token)
    const account = username ? accounts.get(username) : undefined
    return account ?? fail('unauthorized', '登录状态已失效，请重新登录')
  }
  const nextRev = (account: FakeAccount) => { account.rev = (account.rev ?? 1) + 1 }
  const guarded = async (token: string, fn: (account: FakeAccount) => CloudAccountResult): Promise<CloudAccountResult> => {
    if (offline) return NETWORK
    const account = auth(token)
    if (isError(account)) return account
    return fn(account)
  }

  const api: CloudAccountApi = {
    async register(username, password) {
      if (offline) return NETWORK
      if (!/^[\u4e00-\u9fa5A-Za-z0-9_]{2,12}$/.test(username)) return fail('invalid', '用户名需为 2–12 位中文、字母、数字或下划线')
      if (password.length < 4) return fail('invalid', '密码至少 4 位')
      if (accounts.has(username)) return fail('exists', '这个用户名已经注册过了，换个名字或直接登录')
      const salt = 'salt-' + username
      const account: FakeAccount = {
        username, salt, passwordHash: await legacyPasswordHash(password, salt), characterId: '',
        balance: 1000, baseAmount: 1,
        stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
        savedMatch: null, createdAt: 1, lastLoginAt: 1, rev: 1,
      }
      accounts.set(username, account)
      return ok(account, issue(username))
    },
    async login(username, password) {
      if (offline) return NETWORK
      const account = accounts.get(username)
      if (!account) return fail('no_account', '没有这个账号，先注册一个吧')
      if (await legacyPasswordHash(password, account.salt) !== account.passwordHash) return fail('wrong_password', '密码不对，再想想')
      nextRev(account)
      return ok(account, issue(username))
    },
    async importAccount(raw) {
      if (offline) return NETWORK
      const candidate = (raw ?? {}) as Partial<FakeAccount> & { version?: number }
      if (typeof candidate.username !== 'string' || typeof candidate.salt !== 'string' || typeof candidate.passwordHash !== 'string') {
        return fail('invalid', '本地旧账号数据不完整，无法迁移')
      }
      if (accounts.has(candidate.username)) return fail('exists', '云端已有同名账号')
      const legacy = candidate.version !== 2
      const rawStats = (candidate.stats ?? {}) as Partial<LocalAccountStats>
      const stats: LocalAccountStats = legacy
        ? { rounds: rawStats.rounds ?? 0, wins: rawStats.wins ?? 0, netScore: 0, bankruptcies: 0, clears: 0 }
        : {
          rounds: rawStats.rounds ?? 0,
          wins: rawStats.wins ?? 0,
          netScore: rawStats.netScore ?? 0,
          bankruptcies: rawStats.bankruptcies ?? 0,
          clears: rawStats.clears ?? 0,
        }
      const account: FakeAccount = {
        username: candidate.username,
        salt: candidate.salt,
        passwordHash: candidate.passwordHash,
        characterId: candidate.characterId ?? '',
        balance: legacy ? 1000 : candidate.balance ?? 1000,
        baseAmount: 1,
        stats,
        savedMatch: legacy ? null : structuredClone(candidate.savedMatch ?? null),
        createdAt: candidate.createdAt ?? 1,
        lastLoginAt: candidate.lastLoginAt ?? 1,
        rev: 1,
      }
      accounts.set(account.username, account)
      return ok(account, issue(account.username))
    },
    async logout(token) {
      sessions.delete(token)
      return { ok: true }
    },
    async me(token) {
      if (offline) return NETWORK
      return guarded(token, (account) => ok(account))
    },
    async save(token, baseRev, profile: CloudSaveSnapshot) {
      return guarded(token, (account) => {
        if (baseRev !== (account.rev ?? 1)) {
          return fail('conflict', '云端进度已在其他设备更新，请选择保留哪一份', profileOf(account))
        }
        if (!profile || !Number.isFinite(Number(profile.balance))) return fail('invalid', '保存内容不合法')
        const next = structuredClone(profile)
        const rounds = Math.max(0, Math.floor(Number(next.stats?.rounds) || 0))
        const baseAmount = 1
        const changing = Boolean(account.characterId) && next.characterId !== '' && next.characterId !== account.characterId
        if (changing && account.savedMatch && account.balance >= 1) {
          return fail('locked', '对局进行中，破产重新开始后才能更换角色')
        }
        account.balance = Math.round(Number(next.balance))
        account.characterId = next.characterId
        account.baseAmount = baseAmount
        account.stats = {
          rounds: Math.max(0, Math.floor(Number(next.stats?.rounds) || 0)),
          wins: Math.min(rounds, Math.max(0, Math.floor(Number(next.stats?.wins) || 0))),
          netScore: Math.round(Number(next.stats?.netScore) || 0),
          bankruptcies: Math.max(0, Math.floor(Number(next.stats?.bankruptcies) || 0)),
          clears: Math.max(0, Math.floor(Number(next.stats?.clears) || 0)),
        }
        account.savedMatch = next.savedMatch
          ? { ...structuredClone(next.savedMatch), baseAmount }
          : null
        if (next.progression) account.progression = structuredClone(next.progression)
        nextRev(account)
        return ok(account)
      })
    },
  }

  return {
    api,
    setOffline(value: boolean) { offline = value },
    seed(account: Omit<FakeAccount, 'salt' | 'passwordHash' | 'rev'> & { password: string }) {
      const { password, ...rest } = account
      const salt = 'seed-' + account.username
      const stored: FakeAccount = { ...structuredClone(rest), salt, passwordHash: '', rev: 1 }
      accounts.set(account.username, stored)
      return legacyPasswordHash(password, salt).then((hash) => { stored.passwordHash = hash })
    },
    peek(username: string): FakeAccount | undefined {
      const account = accounts.get(username)
      return account ? structuredClone(account) : undefined
    },
  }
}

function makeStore(storage: LocalStorageLike, fake: ReturnType<typeof createFakeCloudApi>): LocalAccountStore {
  return createLocalAccountStore(storage, { api: fake.api, autoRetry: false })
}

describe('localAccountStore（云端账号）', () => {
  it('registers an account with 1000 元 (1 元场起始资金) / 1 元底注 / zero stats on the cloud; never stores raw password', async () => {
    const storage = memoryStorage()
    const fake = createFakeCloudApi()
    const store = makeStore(storage, fake)

    expect(await store.register('雀友一号', 'abcd1234')).toEqual({ ok: true })
    expect(store.current.value).toMatchObject({
      username: '雀友一号',
      characterId: '',
      balance: 1000,
      baseAmount: 1,
      stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: null,
    })
    // 账号已在云端，且本机只缓存档案 / 令牌 / 待同步队列，不存明文密码、也不存旧本地账号表
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1000, baseAmount: 1 })
    const raw = JSON.stringify(storage.dump())
    expect(raw).not.toContain('abcd1234')
    expect(raw).not.toContain('cobfeel_local_accounts_v1')
    expect(raw).toContain('cobfeel_cloud_state_v1')
    await store.ready
    // 刷新页面（新 store 共用本机存储）：先读缓存立即恢复登录，再从云端刷新
    const reloaded = makeStore(storage, fake)
    expect(reloaded.current.value?.username).toBe('雀友一号')
    await reloaded.ready
    expect(reloaded.current.value?.username).toBe('雀友一号')
  })

  it('rejects duplicate usernames, bad usernames and short passwords', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    expect((await store.register('甲', '1234')).ok).toBe(false) // 太短
    expect((await store.register('雀友一号', '123')).ok).toBe(false) // 密码太短
    expect((await store.register('雀友一号', '1234')).ok).toBe(true)
    const duplicate = await store.register('雀友一号', '5678')
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error).toContain('已经注册')
  })

  it('logs in with the right password, rejects a wrong one and supports logout', async () => {
    const fake = createFakeCloudApi()
    await fake.seed({
      username: '雀友一号', password: '1234', characterId: 'wanan', balance: 1080, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 80, bankruptcies: 0, clears: 0 }, savedMatch: null,
      createdAt: 1, lastLoginAt: 1,
    })
    const store = makeStore(memoryStorage(), fake)

    const missing = await store.login('没这人', '1234')
    expect(missing.ok).toBe(false)
    expect(missing.error).toContain('没有这个账号')
    const wrong = await store.login('雀友一号', '9999')
    expect(wrong.ok).toBe(false)
    expect(wrong.error).toContain('密码不对')

    expect(await store.login('雀友一号', '1234')).toEqual({ ok: true })
    expect(store.current.value).toMatchObject({ username: '雀友一号', characterId: 'wanan', balance: 1080 })

    await store.logout()
    expect(store.current.value).toBeNull()
    await Promise.resolve()
  })

  it('sends every change to the cloud: another device logging in sees identical progress', async () => {
    const fake = createFakeCloudApi()
    const deviceA = makeStore(memoryStorage(), fake)
    await deviceA.register('妈妈', '1234')

    expect(deviceA.setCharacter('qingyuan')).toEqual({ ok: true })
    expect(deviceA.setCharacter('不存在')).toMatchObject({ ok: false })
    // 全场固定 1 元场：底注恒为 1 元
    expect(deviceA.current.value?.baseAmount).toBe(1)

    deviceA.applyRoundOutcome({ result: round(), balance: 1032 })
    deviceA.applyRoundOutcome({
      result: round({ winnerIndex: 2, draw: false, scoreChanges: [{ playerIndex: 0, name: '我', avatar: '', score: 1012, delta: -20 }] }),
      balance: 1012,
    })
    deviceA.applyRoundOutcome({
      result: round({ draw: true, winnerIndex: undefined, scoreChanges: undefined }),
      balance: 1012,
      clears: 1,
    })
    deviceA.saveMatchProgress(savedMatch({ baseAmount: 1 }))
    await deviceA.sync()
    expect(deviceA.pendingSyncCount.value).toBe(0)
    expect(deviceA.current.value?.stats).toEqual({ rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 1 })
    expect(deviceA.syncStatus.value).toBe('idle')

    // 云端数据一致
    expect(fake.peek('妈妈')).toMatchObject({
      characterId: 'qingyuan', balance: 1012, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 1 },
      savedMatch: { rulesetId: 'jianan-legacy', baseAmount: 1, round: 3, dealer: 2, honba: 1, scores: [1080, 900, 1100, 920] },
    })

    // 另一台设备（电脑 / App）登录同一账号：角色、余额、战绩、存档完全一样
    const deviceB = makeStore(memoryStorage(), fake)
    await deviceB.login('妈妈', '1234')
    expect(deviceB.current.value).toMatchObject({
      username: '妈妈', characterId: 'qingyuan', balance: 1012, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 1 },
    })
    expect(deviceB.current.value?.savedMatch).toMatchObject({
      rulesetId: 'jianan-legacy', baseAmount: 1, round: 3,
      rivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼'],
      usedRivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉'],
    })

    // B 端清掉存档 → 云端清除 → A 端 sync 后也看不到存档了
    deviceB.clearSavedMatch()
    await deviceB.sync()
    await deviceA.sync()
    expect(deviceB.current.value?.savedMatch).toBeNull()
    expect(deviceA.current.value?.savedMatch).toBeNull()
  })

  it('normalizes legacy lotus-legacy savedMatch rulesetId to jianan-legacy on reload', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('老存档', '1234')
    store.saveMatchProgress({ ...savedMatch(), rulesetId: 'lotus-legacy' as never })
    // 刷新页面（新 store 读同一份本机缓存）：旧规则 id 归一成 jianan-legacy，对手名单与已击败记录原样保留
    const reloaded = makeStore(storage, fake)
    expect(reloaded.current.value?.savedMatch).toMatchObject({
      rulesetId: 'jianan-legacy',
      rivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼'],
      usedRivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉'],
    })
    await reloaded.ready
  })

  it('savedMatch 里的全国旧角色名读档时自动补全地名（在座 / 已用 / 已淘汰名单）', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('旧国名册', '1234')
    store.saveMatchProgress(savedMatch({
      rivalNames: ['驴肉火烧', '刀削面', '老边饺子'],
      usedRivalNames: ['驴肉火烧', '刀削面', '老边饺子', '港式鸡蛋仔'],
      eliminated: [{ name: '锅包肉', total: -100 }],
    }))
    const reloaded = makeStore(storage, fake)
    expect(reloaded.current.value?.savedMatch).toMatchObject({
      rivalNames: ['河北驴肉火烧', '山西刀削面', '辽宁老边饺子'],
      usedRivalNames: ['河北驴肉火烧', '山西刀削面', '辽宁老边饺子', '香港鸡蛋仔'],
      eliminated: [{ name: '黑龙江锅包肉', total: -100 }],
    })
    await reloaded.ready
  })

  it('keeps each account separate across logins on the same device', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('爸爸', '1234')
    await store.register('妈妈', '1234')
    expect(store.current.value?.username).toBe('妈妈')
    store.setCharacter('qingyuan')
    store.applyRoundOutcome({ result: round(), balance: 1032 })
    store.saveMatchProgress(savedMatch())
    await store.sync()

    await store.logout()
    expect(await store.login('爸爸', '1234')).toEqual({ ok: true })
    expect(store.current.value).toMatchObject({ username: '爸爸', characterId: '', balance: 1000, baseAmount: 1 })
    expect(store.current.value?.stats).toEqual({ rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 })
    expect(store.current.value?.savedMatch).toBeNull()
    expect(store.setCharacter('jizhou')).toEqual({ ok: true })

    // 刷新页面（新 store 共用本机存储）：爸爸的会话还在
    const reloaded = makeStore(storage, fake)
    expect(reloaded.current.value).toMatchObject({ username: '爸爸', characterId: 'jizhou' })
    await reloaded.ready
    await reloaded.logout()
    await reloaded.login('妈妈', '1234')
    expect(reloaded.current.value).toMatchObject({ username: '妈妈', characterId: 'qingyuan', balance: 1032, baseAmount: 1 })
    expect(reloaded.current.value?.savedMatch?.scores).toEqual([1080, 900, 1100, 920])
  })

  it('savedMatch 战绩 banked 持久化：旧存档缺字段按 0 补齐，新存档原样保留', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('战绩测试', '1234')
    store.saveMatchProgress(savedMatch({ banked: [120, 30, 0, 55] }))
    expect(store.current.value?.savedMatch?.banked).toEqual([120, 30, 0, 55])
    await store.sync()
    await store.logout()
    await store.login('战绩测试', '1234')
    expect(store.current.value?.savedMatch?.banked).toEqual([120, 30, 0, 55])

    // 旧存档没有 banked 字段：读入补 [0, 0, 0, 0]
    const legacyFake = createFakeCloudApi()
    const legacyMatch = savedMatch()
    await legacyFake.seed({
      username: '老战绩', password: '1234', characterId: 'wanan', balance: 100, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: { ...legacyMatch, updatedAt: 1, banked: undefined as unknown as number[] },
      createdAt: 1, lastLoginAt: 1,
    })
    const legacyStore = makeStore(memoryStorage(), legacyFake)
    expect(await legacyStore.login('老战绩', '1234')).toEqual({ ok: true })
    expect(legacyStore.current.value?.savedMatch?.banked).toEqual([0, 0, 0, 0])
  })

  it('savedMatch eliminated 持久化：淘汰对手定格总资产原样保留，脏数据过滤、旧存档补空数组', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('排名测试', '1234')
    store.saveMatchProgress(savedMatch({
      eliminated: [
        { name: '永丰霉鱼', total: 130 },
        { name: '', total: 99 },
        { name: '峡江米粉', total: -5 },
        { name: '永丰霉鱼', total: 200 },
      ],
    }))
    expect(store.current.value?.savedMatch?.eliminated).toEqual([
      { name: '永丰霉鱼', total: 130 },
      { name: '峡江米粉', total: -5 },
    ])
    await store.sync()
    await store.logout()
    await store.login('排名测试', '1234')
    expect(store.current.value?.savedMatch?.eliminated).toEqual([
      { name: '永丰霉鱼', total: 130 },
      { name: '峡江米粉', total: -5 },
    ])

    const legacyFake = createFakeCloudApi()
    const legacyMatch = savedMatch()
    await legacyFake.seed({
      username: '老排名', password: '1234', characterId: 'wanan', balance: 100, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: { ...legacyMatch, updatedAt: 1, eliminated: undefined },
      createdAt: 1, lastLoginAt: 1,
    })
    const legacyStore = makeStore(memoryStorage(), legacyFake)
    expect(await legacyStore.login('老排名', '1234')).toEqual({ ok: true })
    expect(legacyStore.current.value?.savedMatch?.eliminated).toEqual([])
  })

  it('savedMatch eliminated 明细：balance/banked 原样保留并按明细校正 total，旧版无明细记录保持原样', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('明细测试', '1234')
    store.saveMatchProgress(savedMatch({
      eliminated: [
        { name: '永丰霉鱼', total: 0, balance: -17, banked: 0 },
        { name: '吉水腐竹', total: 999, balance: -4, banked: 0 },
        { name: '峡江米粉', total: 130 },
      ],
    }))
    expect(store.current.value?.savedMatch?.eliminated).toEqual([
      { name: '永丰霉鱼', total: -17, balance: -17, banked: 0 },
      { name: '吉水腐竹', total: -4, balance: -4, banked: 0 },
      { name: '峡江米粉', total: 130 },
    ])
  })

  it('savedMatch 出场局数与淘汰局数持久化：新字段原样保留，旧存档按 round - 1 补齐', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('场均测试', '1234')
    store.saveMatchProgress(savedMatch({
      round: 7,
      roundsPlayed: [7, 5, 0, 2.9],
      eliminated: [
        { name: '永丰霉鱼', total: -40, balance: -60, banked: 20, rounds: 12 },
        { name: '峡江米粉', total: -5 },
      ],
    }))
    expect(store.current.value?.savedMatch?.roundsPlayed).toEqual([7, 5, 0, 2])
    expect(store.current.value?.savedMatch?.eliminated).toEqual([
      { name: '永丰霉鱼', total: -40, balance: -60, banked: 20, rounds: 12 },
      { name: '峡江米粉', total: -5 },
    ])
    await store.sync()
    await store.logout()
    await store.login('场均测试', '1234')
    expect(store.current.value?.savedMatch?.roundsPlayed).toEqual([7, 5, 0, 2])
    expect(store.current.value?.savedMatch?.eliminated).toEqual([
      { name: '永丰霉鱼', total: -40, balance: -60, banked: 20, rounds: 12 },
      { name: '峡江米粉', total: -5 },
    ])

    // 旧存档没有 roundsPlayed：按已打到第几局（round - 1）近似补齐四家，避免场均排名除以 0。
    const legacyFake = createFakeCloudApi()
    const legacyMatch = savedMatch({ round: 6 })
    await legacyFake.seed({
      username: '老场均', password: '1234', characterId: 'wanan', balance: 100, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: { ...legacyMatch, updatedAt: 1, roundsPlayed: undefined as unknown as number[] },
      createdAt: 1, lastLoginAt: 1,
    })
    const legacyStore = makeStore(memoryStorage(), legacyFake)
    expect(await legacyStore.login('老场均', '1234')).toEqual({ ok: true })
    expect(legacyStore.current.value?.savedMatch?.roundsPlayed).toEqual([5, 5, 5, 5])

    // 脏数据逐项兜底：非数字和负数按 0 / fallback 归整，小数向下取整。
    const dirtyFake = createFakeCloudApi()
    const dirtyMatch = savedMatch({ round: 5 })
    await dirtyFake.seed({
      username: '脏场均', password: '1234', characterId: 'wanan', balance: 100, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: { ...dirtyMatch, updatedAt: 1, roundsPlayed: [4, 'bad', -3, 2.9] as unknown as number[] },
      createdAt: 1, lastLoginAt: 1,
    })
    const dirtyStore = makeStore(memoryStorage(), dirtyFake)
    expect(await dirtyStore.login('脏场均', '1234')).toEqual({ ok: true })
    expect(dirtyStore.current.value?.savedMatch?.roundsPlayed).toEqual([4, 4, 0, 2])
  })

  it('records bankruptcy and clearing counts; restarting after bankruptcy resets balance and net score only', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('雀友一号', '1234')
    store.applyRoundOutcome({ result: round(), balance: 1032 })
    store.applyRoundOutcome({
      result: round({ winnerIndex: 1, scoreChanges: [{ playerIndex: 0, name: '我', avatar: '', score: -48, delta: -48 }] }),
      balance: -48,
      bankrupt: true,
      clears: 1,
    })
    store.saveMatchProgress(savedMatch({ scores: [-48, 900, 1100, 920] }))

    expect(store.current.value?.balance).toBe(-48)
    expect(store.current.value?.stats).toEqual({ rounds: 2, wins: 1, netScore: 0, bankruptcies: 1, clears: 1 })
    await store.sync()
    expect(fake.peek('雀友一号')).toMatchObject({
      balance: -48,
      stats: { rounds: 2, wins: 1, netScore: 0, bankruptcies: 1, clears: 1 },
    })

    expect(store.restartAfterBankruptcy()).toEqual({ ok: true })
    expect(store.current.value?.balance).toBe(1000)
    // 破产不再清空闯关进度：存档保留下来当进度载体（对手名单/余额/已击败）
    expect(store.current.value?.savedMatch).not.toBeNull()
    expect(store.current.value?.stats).toEqual({ rounds: 2, wins: 1, netScore: 0, bankruptcies: 1, clears: 1 })
    await store.sync()
    expect(fake.peek('雀友一号')).toMatchObject({
      balance: 1000,
      stats: { rounds: 2, wins: 1, netScore: 0, bankruptcies: 1, clears: 1 },
    })

    // 没破产时不允许“重新开始”白拿重置
    expect(store.restartAfterBankruptcy()).toMatchObject({ ok: false })
  })

  it('resetRoundProgress clears the saved match, restores the starting stack and resets net score while keeping unlocks and identity', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('雀友一号', '1234')
    store.setCharacter('qingyuan')
    store.applyRoundOutcome({ result: round(), balance: 740, clears: 1 })
    store.saveMatchProgress(savedMatch({ baseAmount: 1, round: 4 }))

    expect(store.resetRoundProgress()).toMatchObject({ ok: true, carriedToUnlockFunds: 0, unlockFunds: 0 })
    expect(store.current.value).toMatchObject({
      characterId: 'qingyuan',
      balance: 1000,
      baseAmount: 1,
      savedMatch: null,
      stats: { rounds: 1, wins: 1, netScore: 0, bankruptcies: 0, clears: 1 },
    })
    await store.sync()
    expect(fake.peek('雀友一号')).toMatchObject({
      balance: 1000,
      savedMatch: null,
      stats: { rounds: 1, wins: 1, netScore: 0, clears: 1 },
    })
  })

  it('auto-migrates a legacy v1 local account on startup: keeps rounds/wins, zeroes points score, drops old saves', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    storage.setItem('cobfeel_local_accounts_v1', JSON.stringify({
      老玩家: {
        username: '老玩家',
        salt: 'x',
        passwordHash: await legacyPasswordHash('1234', 'x'),
        characterId: 'qingyuan',
        stats: { rounds: 9, wins: 4, netScore: 128 },
        savedMatch: {
          rulesetId: 'jianan-legacy', matchType: 'east', round: 3, dealer: 1, honba: 0,
          scores: [2140, 1960, 2000, 1900], updatedAt: 1,
        },
        createdAt: 1,
        lastLoginAt: 2,
      },
    }))
    storage.setItem('cobfeel_local_session_v1', '老玩家')

    const store = makeStore(storage, fake)
    // 首屏立即用旧账号档案顶上，不闪登录页
    expect(store.current.value).toMatchObject({
      username: '老玩家', characterId: 'qingyuan', balance: 1000, baseAmount: 1,
    })
    expect(store.current.value?.stats).toEqual({ rounds: 9, wins: 4, netScore: 0, bankruptcies: 0, clears: 0 })
    expect(store.current.value?.savedMatch).toBeNull()

    await store.ready
    // 云端已有该账号（完整迁移），旧会话被替换成云端会话
    expect(fake.peek('老玩家')).toMatchObject({
      characterId: 'qingyuan', balance: 1000, baseAmount: 1,
      stats: { rounds: 9, wins: 4, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: null,
    })
    expect(storage.getItem('cobfeel_local_session_v1')).toBeNull()
    expect(storage.getItem('cobfeel_cloud_state_v1')).toBeTruthy()

    // 另一台设备（如安卓 App）用原密码登录，拿到同一份进度
    const app = makeStore(memoryStorage(), fake)
    expect(await app.login('老玩家', '1234')).toEqual({ ok: true })
    expect(app.current.value).toMatchObject({
      username: '老玩家', characterId: 'qingyuan', balance: 1000, baseAmount: 1,
      stats: { rounds: 9, wins: 4, netScore: 0, bankruptcies: 0, clears: 0 },
    })
  })

  it('auto-migrates a legacy v2 local account with balance, base amount, stats and saved match intact', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    storage.setItem('cobfeel_local_accounts_v1', JSON.stringify({
      妈妈: {
        version: 2,
        username: '妈妈',
        salt: 'y',
        passwordHash: await legacyPasswordHash('1234', 'y'),
        characterId: 'wanan',
        balance: 1012,
        baseAmount: 1,
        stats: { rounds: 60, wins: 20, netScore: 12, bankruptcies: 1, clears: 2 },
        savedMatch: { ...savedMatch({ baseAmount: 1, round: 5 }), updatedAt: 9 },
        createdAt: 1,
        lastLoginAt: 2,
      },
    }))
    storage.setItem('cobfeel_local_session_v1', '妈妈')

    const store = makeStore(storage, fake)
    expect(store.current.value).toMatchObject({ username: '妈妈', characterId: 'wanan', balance: 1012 })
    await store.ready
    expect(fake.peek('妈妈')).toMatchObject({
      characterId: 'wanan', balance: 1012, baseAmount: 1,
      stats: { rounds: 60, wins: 20, netScore: 12, bankruptcies: 1, clears: 2 },
      savedMatch: { round: 5, scores: [1080, 900, 1100, 920] },
    })
    // 迁移后的后续操作直接走云端
    const app = makeStore(memoryStorage(), fake)
    await app.login('妈妈', '1234')
    expect(app.current.value?.savedMatch?.round).toBe(5)
    expect(app.restartAfterBankruptcy().ok).toBe(false) // 余额还够
  })

  it('logs into the cloud-only account; falls back to migrating a legacy local account when cloud has no such user', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    storage.setItem('cobfeel_local_accounts_v1', JSON.stringify({
      老玩家: {
        version: 2,
        username: '老玩家',
        salt: 'z',
        passwordHash: await legacyPasswordHash('1234', 'z'),
        characterId: 'anfu',
        balance: 1234,
        baseAmount: 1,
        stats: { rounds: 51, wins: 10, netScore: 234, bankruptcies: 0, clears: 0 },
        savedMatch: null,
        createdAt: 1,
        lastLoginAt: 2,
      },
    }))
    const store = makeStore(storage, fake)

    // 密码不对：不迁移，提示没有这个账号
    expect((await store.login('老玩家', '9999')).ok).toBe(false)
    expect(fake.peek('老玩家')).toBeUndefined()

    // 密码正确：云端没有 → 用本地记录导入并登录
    expect(await store.login('老玩家', '1234')).toEqual({ ok: true })
    expect(store.current.value).toMatchObject({ username: '老玩家', characterId: 'anfu', balance: 1234 })
    expect(fake.peek('老玩家')).toMatchObject({ balance: 1234, stats: { rounds: 51, netScore: 234 } })

    // 云端已有同名账号但密码不同：不覆盖云端，提示密码不对
    await fake.seed({
      username: '新号', password: 'abcd', characterId: 'jizhou', balance: 100, baseAmount: 1,
      stats: { rounds: 1, wins: 0, netScore: -500, bankruptcies: 1, clears: 0 }, savedMatch: null, createdAt: 1, lastLoginAt: 1,
    })
    const conflict = await store.login('新号', '1234')
    expect(conflict.ok).toBe(false)
    expect(fake.peek('新号')?.balance).toBe(100)
  })

  it('when auto-migration hits an existing cloud account, signs out and explains why', async () => {
    const fake = createFakeCloudApi()
    await fake.seed({
      username: '老玩家', password: 'abcd', characterId: 'jishui', balance: 888, baseAmount: 1,
      stats: { rounds: 1, wins: 0, netScore: -112, bankruptcies: 0, clears: 0 }, savedMatch: null, createdAt: 1, lastLoginAt: 1,
    })
    const storage = memoryStorage()
    storage.setItem('cobfeel_local_accounts_v1', JSON.stringify({
      老玩家: {
        version: 2, username: '老玩家', salt: 'q', passwordHash: await legacyPasswordHash('1234', 'q'),
        characterId: 'anfu', balance: 1000, baseAmount: 1,
        stats: { rounds: 10, wins: 2, netScore: 500, bankruptcies: 0, clears: 0 }, savedMatch: null, createdAt: 1, lastLoginAt: 2,
      },
    }))
    storage.setItem('cobfeel_local_session_v1', '老玩家')

    const store = makeStore(storage, fake)
    await store.ready
    expect(store.current.value).toBeNull()
    expect(store.consumeNotice()).toContain('云端已有同名账号')
    expect(fake.peek('老玩家')?.balance).toBe(888)
    expect(storage.getItem('cobfeel_local_session_v1')).toBeNull()
    // 用云端密码登录拿到云端那份数据
    expect(await store.login('老玩家', 'abcd')).toEqual({ ok: true })
    expect(store.current.value?.balance).toBe(888)
  })

  it('queues changes while offline, keeps them across reloads and flushes them once back online', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('雀友一号', '1234')
    store.setCharacter('wanan')
    await store.sync()
    expect(store.pendingSyncCount.value).toBe(0)

    // 断网：本地照常记战绩/存档/角色，操作排队等待补传
    fake.setOffline(true)
    expect(store.setCharacter('jishui')).toEqual({ ok: true })
    store.applyRoundOutcome({ result: round(), balance: 1032 })
    store.saveMatchProgress(savedMatch())
    await store.sync()
    expect(store.syncStatus.value).toBe('offline')
    expect(store.current.value).toMatchObject({ characterId: 'jishui', balance: 1032 })
    expect(store.pendingSyncCount.value).toBe(1)
    expect(store.dirty.value).toBe(true)
    expect(fake.peek('雀友一号')).toMatchObject({ characterId: 'wanan', balance: 1000, savedMatch: null })

    // 刷新页面（仍然断网）：缓存档案 + 待同步队列都还在
    const reopened = makeStore(storage, fake)
    expect(reopened.current.value).toMatchObject({ characterId: 'jishui', balance: 1032 })
    expect(reopened.pendingSyncCount.value).toBe(1)
    expect(reopened.dirty.value).toBe(true)
    await reopened.ready
    expect(reopened.syncStatus.value).toBe('offline')

    // 恢复联网：sync 后一次性补传，云端与本地一致
    fake.setOffline(false)
    await reopened.sync()
    expect(reopened.pendingSyncCount.value).toBe(0)
    expect(reopened.syncStatus.value).toBe('idle')
    expect(fake.peek('雀友一号')).toMatchObject({
      characterId: 'jishui', balance: 1032,
      stats: { rounds: 1, wins: 1, netScore: 32, bankruptcies: 0, clears: 0 },
      savedMatch: { round: 3, scores: [1080, 900, 1100, 920] },
    })
    // 另一台设备登录看到补传后的结果
    const other = makeStore(memoryStorage(), fake)
    await other.login('雀友一号', '1234')
    expect(other.current.value).toMatchObject({ characterId: 'jishui', balance: 1032 })
  })

  it('signs out with a notice when the cloud session expires', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('雀友一号', '1234')
    fake.setOffline(false)
    // 云端会话失效（例如服务端清空/过期）
    const state = JSON.parse(storage.getItem('cobfeel_cloud_state_v1') || '{}') as { token?: string }
    await fake.api.logout(state.token || '')
    await store.sync()
    expect(store.current.value).toBeNull()
    expect(store.consumeNotice()).toContain('登录状态已失效')
    expect(storage.getItem('cobfeel_cloud_state_v1')).toBeNull()
  })

  it('旧缓存里的自定义底注统一归一为 1 元场，存档保留且底注字段记为 1', async () => {
    const fake = createFakeCloudApi()
    const seeded = async (baseAmount: number, savedBase = baseAmount) => {
      const account = {
        username: '测试号旧底注', password: '1234', characterId: 'wanan', balance: 1000,
        baseAmount, stats: { rounds: 200, wins: 0, netScore: 0, bankruptcies: 0, clears: 1 },
        savedMatch: { ...savedMatch({ baseAmount: savedBase, round: 2, dealer: 0, honba: 0, scores: [1000, 1000, 1000, 1000] }), updatedAt: 1 },
        createdAt: 1, lastLoginAt: 1,
      }
      await fake.seed(account)
      const storage = memoryStorage()
      const store = makeStore(storage, fake)
      await store.login(account.username, '1234')
      return store
    }

    const legacy = await seeded(3.5)
    expect(legacy.current.value?.baseAmount).toBe(1)
    expect(legacy.current.value?.savedMatch?.baseAmount).toBe(1)
    expect(legacy.current.value?.balance).toBe(1000)
  })

  it('新账号与对手同带 1000 元；中途余额保留，破产恢复按 1000 元，存档底注固定 1 元', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('雀友一号', '1234')
    expect(store.current.value).toMatchObject({ balance: 1000, baseAmount: 1 })

    // 打了一局后余额 13 元，有存档；余额不会被改回起始资金
    store.applyRoundOutcome({ result: round(), balance: 13, clears: 1 })
    store.saveMatchProgress(savedMatch({ baseAmount: 1 }))
    expect(store.current.value?.balance).toBe(13)
    expect(store.current.value?.savedMatch?.baseAmount).toBe(1)

    // 破产后重新开始：恢复到起始资金 1000 元（不再按底注重算）
    store.applyRoundOutcome({
      result: round({ winnerIndex: 1, scoreChanges: [{ playerIndex: 0, name: '我', avatar: '', score: -1, delta: -26 }] }),
      balance: 0,
      bankrupt: true,
    })
    expect(store.current.value?.balance).toBe(0)
    expect(store.restartAfterBankruptcy()).toEqual({ ok: true })
    expect(store.current.value?.balance).toBe(1000)
    expect(store.current.value?.savedMatch?.baseAmount).toBe(1)
  })

  it('blocks character changes while a saved match is in progress; unlocks after bankruptcy / clearing the save', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('雀友一号', '1234')
    expect(store.setCharacter('qingyuan')).toEqual({ ok: true })
    expect(store.setCharacter('wanan')).toEqual({ ok: true })

    store.saveMatchProgress(savedMatch())
    expect(store.setCharacter('jishui')).toMatchObject({ ok: false, error: expect.stringContaining('对局进行中') })
    expect(store.current.value?.characterId).toBe('wanan')
    expect(store.setCharacter('wanan')).toEqual({ ok: true })

    store.applyRoundOutcome({
      result: round({ winnerIndex: 1, scoreChanges: [{ playerIndex: 0, name: '我', avatar: '', score: 0, delta: -100 }] }),
      balance: 0,
      bankrupt: true,
    })
    expect(store.current.value?.savedMatch).not.toBeNull()
    expect(store.setCharacter('jishui')).toEqual({ ok: true })
    expect(store.current.value?.characterId).toBe('jishui')

    store.applyRoundOutcome({ result: round(), balance: 500 })
    store.clearSavedMatch()
    expect(store.setCharacter('qingyuan')).toEqual({ ok: true })
    await store.sync()
    expect(fake.peek('雀友一号')).toMatchObject({ characterId: 'qingyuan', savedMatch: null })
  })

  it('multi-device conflict: stale save is rejected without overwriting; resolveConflict picks the winner', async () => {
    const fake = createFakeCloudApi()
    const a = makeStore(memoryStorage(), fake)
    await a.register('雀友一号', '1234')
    a.setCharacter('qingyuan')
    await a.sync()
    const b = makeStore(memoryStorage(), fake)
    await b.login('雀友一号', '1234')

    // B 端先打一局保存 → 云端版本前进
    b.applyRoundOutcome({ result: round(), balance: 1032 })
    await b.sync()
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1032, stats: { rounds: 1 } })

    // A 端用旧版本号保存 → 冲突：本机草稿保留，云端不被覆盖
    a.applyRoundOutcome({
      result: round({ winnerIndex: 1, scoreChanges: [{ playerIndex: 0, name: '我', avatar: '', score: 980, delta: -20 }] }),
      balance: 980,
    })
    await a.sync()
    expect(a.syncStatus.value).toBe('conflict')
    expect(a.conflict.value?.cloud.balance).toBe(1032)
    expect(a.current.value?.balance).toBe(980)
    expect(a.dirty.value).toBe(true)
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1032 })
    // 冲突期间再点同步也不会偷偷覆盖
    await a.sync()
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1032 })

    // 选「载入云端」：本机草稿丢弃
    a.resolveConflict('cloud')
    expect(a.current.value?.balance).toBe(1032)
    expect(a.dirty.value).toBe(false)
    expect(a.syncStatus.value).toBe('idle')
    expect(a.conflict.value).toBeNull()
    expect(a.consumeNotice()).toContain('云端')

    // 再次分叉，这次选「用本机覆盖云端」
    b.applyRoundOutcome({ result: round(), balance: 1100 })
    await b.sync()
    a.applyRoundOutcome({ result: round(), balance: 1200 })
    await a.sync()
    expect(a.conflict.value).not.toBeNull()
    a.resolveConflict('local')
    await a.sync()
    expect(a.syncStatus.value).toBe('idle')
    expect(a.dirty.value).toBe(false)
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1200 })
    // B 端没有本机改动，同步后直接看到 A 的进度
    await b.sync()
    expect(b.current.value?.balance).toBe(1200)
  })

  it('manual saveNow pushes right away, reports offline failure and keeps the draft', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('雀友一号', '1234')
    expect(await store.saveNow()).toEqual({ ok: true })

    store.applyRoundOutcome({ result: round(), balance: 1032 })
    expect(await store.saveNow()).toEqual({ ok: true })
    expect(store.dirty.value).toBe(false)
    expect(store.lastSavedAt.value).not.toBeNull()
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1032 })

    fake.setOffline(true)
    store.applyRoundOutcome({ result: round(), balance: 1064 })
    const offline = await store.saveNow()
    expect(offline.ok).toBe(false)
    expect(offline.error).toContain('连不上')
    expect(store.dirty.value).toBe(true)
    expect(store.syncStatus.value).toBe('offline')
    expect(store.current.value?.balance).toBe(1064)

    fake.setOffline(false)
    expect(await store.saveNow()).toEqual({ ok: true })
    expect(store.dirty.value).toBe(false)
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1064, stats: { rounds: 2 } })
  })

  it('manual saveNow reports offline and expired-session failures even when there are no unsaved changes', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('雀友一号', '1234')
    expect(store.dirty.value).toBe(false)

    fake.setOffline(true)
    const offline = await store.saveNow()
    expect(offline.ok).toBe(false)
    expect(offline.error).toContain('连不上')
    expect(store.current.value?.username).toBe('雀友一号')

    fake.setOffline(false)
    const state = JSON.parse(storage.getItem('cobfeel_cloud_state_v1') || '{}') as { token?: string }
    await fake.api.logout(state.token || '')
    const expired = await store.saveNow()
    expect(expired.ok).toBe(false)
    expect(expired.error).toContain('登录状态已失效')
    expect(store.current.value).toBeNull()
  })

  it('logout is blocked while unsaved local progress cannot be synced', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('退出测试', '1234')
    await store.sync()
    store.applyRoundOutcome({ result: round(), balance: 1000 })
    expect(await store.saveNow()).toEqual({ ok: true })

    // 断网后产生未保存改动：退出必须先尝试保存，失败则取消退出
    fake.setOffline(true)
    store.applyRoundOutcome({ result: round(), balance: 1032 })
    expect(store.dirty.value).toBe(true)
    const blocked = await store.logout()
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('已取消退出登录')
    expect(store.current.value?.username).toBe('退出测试')
    expect(store.current.value?.balance).toBe(1032)
    expect(store.dirty.value).toBe(true)
    expect(storage.getItem('cobfeel_cloud_state_v1')).toContain('退出测试')

    // 联网后退出：先把本机进度保存到云端，再清本机会话
    fake.setOffline(false)
    expect(await store.logout()).toEqual({ ok: true })
    expect(store.current.value).toBeNull()
    expect(fake.peek('退出测试')).toMatchObject({ balance: 1032 })
  })

  it('logout still works offline when there are no unsaved changes', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('离线退出', '1234')
    await store.sync()
    fake.setOffline(true)
    expect(await store.logout()).toEqual({ ok: true })
    expect(store.current.value).toBeNull()
  })

  it('setCharacter only allows unlocked characters (吉安 13 初始；其余靠击败或余钱解锁)', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('角色解锁', '1234')
    expect(store.setCharacter('jx-nanchang')).toMatchObject({ ok: false })
    expect(store.setCharacter('jx-nanchang').error).toContain('还没解锁')
    expect(store.setCharacter('qingyuan')).toEqual({ ok: true })
    expect(store.current.value?.progression.rivalPool).not.toContain('青原土鸡')
    expect(store.current.value?.progression.rivalPool).toHaveLength(12)
  })

  it('finishRegionSeason promotes top 2 to 江西, unlocks defeated rivals, records achievements and resets the new season', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('晋级测试', '1234')
    store.setCharacter('jizhou')
    store.saveMatchProgress(savedMatch())
    const finish = store.finishRegionSeason({
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1, balance: 1200, banked: 0, total: 1200, rounds: 10, averageNet: 20 },
        { name: '青原土鸡', isHuman: false, rank: 2, balance: 1000, banked: 100, total: 1100, rounds: 10, averageNet: 10 },
        { name: '吉水腐竹', isHuman: false, rank: 3, balance: 980, banked: 0, total: 980, rounds: 10, averageNet: -2 },
        { name: '永丰霉鱼', isHuman: false, rank: 4, balance: 900, banked: 0, total: 900, rounds: 10, averageNet: -10 },
      ],
      eliminated: [
        { name: '峡江米粉', total: -50, balance: -50, banked: 0, rounds: 4 },
        { name: '新干蜜桔', total: 1200, balance: 1000, banked: 200, rounds: 3 },
      ],
      humanRank: 1,
    })
    expect(finish.ok).toBe(true)
    expect(finish.outcome).toMatchObject({ transition: 'promoted', region: 'jiangxi', champion: true })
    expect(finish.outcome?.progression.rivalPool).toHaveLength(11)
    expect(finish.newAchievements).toEqual(expect.arrayContaining(['champion-jian', 'first-promotion']))
    const profile = store.current.value!
    expect(profile.progression.region).toBe('jiangxi')
    expect(profile.progression.season).toBe(2)
    expect(profile.progression.championships.jian).toBe(1)
    expect(profile.balance).toBe(1000)
    expect(profile.savedMatch).toBeNull()
    expect(profile.stats.clears).toBe(1)
    // 击败决赛排名低于本家的对手（吉水腐竹 / 永丰霉鱼，吉安角色初始已解锁不重复提示）
    expect(finish.unlocked).toEqual([])
    expect(profile.progression.achievements['champion-jian']).toBeGreaterThan(0)
    expect(profile.progression.achievements['first-promotion']).toBeGreaterThan(0)
    // 本季最终赛区排名快照：决赛四强按名次 1–4，已淘汰对手按场均净收益排 5 名起，未上场列末尾
    const snap = finish.lastSeason!
    expect(snap).toMatchObject({
      region: 'jian',
      season: 1,
      nextRegion: 'jiangxi',
      transition: 'promoted',
      humanRank: 1,
      champion: true,
    })
    expect(snap.standings.slice(0, 2).map((row) => [row.rank, row.name, row.state, row.inPromotionZone])).toEqual([
      [1, '吉州薄酥', 'finalist', true],
      [2, '青原土鸡', 'finalist', true],
    ])
    expect(snap.standings.find((row) => row.name === '新干蜜桔')).toMatchObject({ rank: 5, state: 'defeated', averageNet: 66.67 })
    expect(snap.standings.find((row) => row.name === '峡江米粉')).toMatchObject({ rank: 6, state: 'defeated', averageNet: -262.5 })
    expect(snap.standings.filter((row) => row.state === 'unused').every((row) => row.rank === null && row.total === null)).toBe(true)
    expect(profile.progression.lastSeason).toEqual(snap)
    expect(profile.progression.regionFinals).toEqual({ jian: snap })
  })

  it('keeps the latest final ranking per region and overwrites only the replayed region', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('重打决赛', '1234')
    store.setCharacter('jizhou')
    store.saveMatchProgress(savedMatch())
    const jian1 = store.finishRegionSeason({
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1, balance: 1200, banked: 0, total: 1200, rounds: 10, averageNet: 20 },
        { name: '青原土鸡', isHuman: false, rank: 2, balance: 1000, banked: 100, total: 1100, rounds: 10, averageNet: 10 },
      ],
      humanRank: 1,
    })
    expect(jian1.lastSeason).toMatchObject({ region: 'jian', season: 1, humanRank: 1, transition: 'promoted' })
    expect(Object.keys(store.current.value!.progression.regionFinals)).toEqual(['jian'])

    // 再在江西完赛：两区快照都在，lastSeason 指向刚结束的江西
    const jx = store.finishRegionSeason({
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1, balance: 1100, banked: 0, total: 1100, rounds: 8, averageNet: 12.5 },
        { name: '南昌拌粉', isHuman: false, rank: 2, balance: 1000, banked: 50, total: 1050, rounds: 8, averageNet: 6.25 },
      ],
      humanRank: 1,
    })
    expect(jx.lastSeason).toMatchObject({ region: 'jiangxi', season: 2, humanRank: 1, transition: 'promoted' })
    expect(Object.keys(store.current.value!.progression.regionFinals).sort()).toEqual(['jian', 'jiangxi'])
    expect(store.current.value!.progression.regionFinals.jiangxi).toEqual(jx.lastSeason)

    // 切回吉安重打并完赛（第 2 名晋级）：吉安旧快照被最新覆盖，江西快照保留
    expect(store.switchRegion('jian').ok).toBe(true)
    const jian2 = store.finishRegionSeason({
      standings: [
        { name: '青原土鸡', isHuman: false, rank: 1, balance: 1300, banked: 0, total: 1300, rounds: 9, averageNet: 33.3 },
        { name: '吉州薄酥', isHuman: true, rank: 2, balance: 1050, banked: 0, total: 1050, rounds: 10, averageNet: 5 },
      ],
      humanRank: 2,
    })
    expect(jian2.lastSeason).toMatchObject({ region: 'jian', season: 4, humanRank: 2, transition: 'promoted', champion: false })
    const finals = store.current.value!.progression.regionFinals
    expect(finals.jian).toEqual(jian2.lastSeason)
    expect(finals.jian?.season).toBe(4)
    expect(finals.jian?.humanRank).toBe(2)
    expect(finals.jiangxi).toEqual(jx.lastSeason)
    expect(store.current.value!.progression.lastSeason).toEqual(jian2.lastSeason)
  })

  it('applyRoundOutcome unlocks defeated rivals and 精牌 achievements; bankruptcy demotes with starting balance', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('破产测试', '1234')
    store.setCharacter('jizhou')
    // 直接推到全国赛区
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '青原土鸡', isHuman: false, rank: 2 }], humanRank: 1 })
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '南昌拌粉', isHuman: false, rank: 2 }], humanRank: 1 })
    expect(store.current.value?.progression.region).toBe('china')

    const effects = store.applyRoundOutcome({
      result: round({
        winnerIndex: 0,
        scoreChanges: [{ playerIndex: 0, name: '吉州薄酥', avatar: '', score: 500, delta: 20 }],
        scoreBreakdown: [{ playerIndex: 0, jing: { gangJingPerPayer: 1, jingScore: 5, soleHolder: true, chongGuan: true } }],
      } as unknown as RoundResult),
      balance: 0,
      bankrupt: true,
      defeatedRivalNames: ['南昌拌粉', '北京烤鸭'],
    })
    // 南昌拌粉已在上次江西决赛（本家第 1）解锁，这次只新解锁北京烤鸭
    expect(effects.unlocked.map((c) => c.id)).toEqual(['cn-beijing'])
    expect(effects.newAchievements).toEqual(expect.arrayContaining(['jing-gang', 'chong-guan', 'ba-wang', 'first-win']))
    expect(store.current.value?.progression.unlockedCharacters).toEqual(expect.arrayContaining(['jx-nanchang', 'cn-beijing']))

    const bankrupt = store.handleBankruptcy()
    expect(bankrupt.ok).toBe(true)
    expect(bankrupt.region).toBe('jiangxi')
    expect(bankrupt.demoted).toBe(true)
    expect(bankrupt.notice).toContain('降级')
    const profile = store.current.value!
    expect(profile.progression.region).toBe('jiangxi')
    expect(profile.progression.season).toBe(4)
    expect(profile.progression.relegatedEver).toBe(true)
    expect(profile.balance).toBe(1000)
    expect(profile.savedMatch).toBeNull()
    // 降级不清解锁与成就
    expect(profile.progression.unlockedCharacters).toEqual(expect.arrayContaining(['jx-nanchang', 'cn-beijing']))
    expect(profile.progression.achievements['ba-wang']).toBeGreaterThan(0)
    // 吉安破产：吉安赛区强制重开
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 3 }, { name: '九江茶饼', isHuman: false, rank: 1 }, { name: '南昌拌粉', isHuman: false, rank: 2 }], humanRank: 3 })
    expect(store.current.value?.progression.region).toBe('jiangxi')
  })

  it('buyCharacter 只花角色解锁金（不扣当前赛季余额/存入），云同步后保留', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const store = makeStore(storage, fake)
    await store.register('图鉴买家', '1234')
    store.setCharacter('jizhou')
    // 还没到江西：不能买九江茶饼
    expect(store.buyCharacter('jx-jiujiang')).toMatchObject({ ok: false })
    expect(store.buyCharacter('jx-jiujiang').error).toContain('还没到达')

    // 晋级江西（无结余，解锁金为 0）
    const advance = store.finishRegionSeason({
      standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '青原土鸡', isHuman: false, rank: 2 }],
      humanRank: 1,
    })
    expect(advance.carriedToUnlockFunds).toBe(0)
    expect(store.current.value?.progression.region).toBe('jiangxi')

    // 在江西打到 1800 元并存入 200：当前赛季的钱不能直接拿来解锁
    store.applyRoundOutcome({ result: round(), balance: 1800 })
    store.saveMatchProgress(savedMatch({ banked: [200, 0, 0, 0], scores: [1800, 900, 1100, 920] }))
    const denied = store.buyCharacter('jx-jiujiang')
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('角色解锁金不足')
    expect(store.current.value?.balance).toBe(1800)
    expect(store.current.value?.progression.unlockFunds).toBe(0)

    // 江西赛季结算晋级全国：总资产 1800 + 200 − 1000 = 1000 结余转入角色解锁金；新赛季余额回到 1000
    const finished = store.finishRegionSeason({
      standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '南昌拌粉', isHuman: false, rank: 2 }],
      humanRank: 1,
    })
    expect(finished.carriedToUnlockFunds).toBe(1000)
    expect(store.current.value?.progression.region).toBe('china')
    expect(store.current.value?.progression.unlockFunds).toBe(1000)
    expect(store.current.value?.balance).toBe(1000)
    expect(store.current.value?.savedMatch).toBeNull()

    // 花 25 元角色解锁金买九江茶饼：只扣解锁金，当前赛季余额与存档不受影响
    const bought = store.buyCharacter('jx-jiujiang')
    expect(bought.ok).toBe(true)
    expect(bought.price).toBe(25)
    expect(bought.unlockFunds).toBe(975)
    expect(store.current.value?.progression.unlockFunds).toBe(975)
    expect(store.current.value?.balance).toBe(1000)
    expect(store.current.value?.savedMatch).toBeNull()
    expect(store.current.value?.progression.unlockedCharacters).toContain('jx-jiujiang')
    expect(bought.newAchievements).toEqual([])
    // 买完可换角色
    expect(store.setCharacter('jx-jiujiang')).toEqual({ ok: true })

    // 排行榜开关随整档保存到云端，重新登录后保留（含解锁金与新解锁角色）
    expect(store.setLeaderboardOptOut(true)).toEqual({ ok: true })
    expect(store.current.value?.progression.leaderboardOptOut).toBe(true)
    expect(await store.saveNow()).toEqual({ ok: true })
    expect(fake.peek('图鉴买家')?.progression?.leaderboardOptOut).toBe(true)
    expect(fake.peek('图鉴买家')?.progression?.unlockFunds).toBe(975)
    await store.logout()
    const reloaded = makeStore(memoryStorage(), fake)
    expect(await reloaded.login('图鉴买家', '1234')).toEqual({ ok: true })
    expect(reloaded.current.value?.progression.leaderboardOptOut).toBe(true)
    expect(reloaded.current.value?.progression.unlockFunds).toBe(975)
    expect(reloaded.current.value?.progression.unlockedCharacters).toContain('jx-jiujiang')
  })

  it('赛季结算 / 切区重打 / 破产重开 / 重置本轮都会把本季结余转入角色解锁金', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('解锁金结转', '1234')
    store.setCharacter('jizhou')

    // 吉安打到余额 1400 + 存入 100：总资产 1500，结算晋级江西结转 500
    store.applyRoundOutcome({ result: round(), balance: 1400 })
    store.saveMatchProgress(savedMatch({ banked: [100, 0, 0, 0], scores: [1400, 900, 1100, 920] }))
    const promoted = store.finishRegionSeason({
      standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '青原土鸡', isHuman: false, rank: 2 }],
      humanRank: 1,
    })
    expect(promoted.carriedToUnlockFunds).toBe(500)
    expect(promoted.unlockFunds).toBe(500)
    expect(store.current.value?.progression.unlockFunds).toBe(500)
    expect(store.current.value?.balance).toBe(1000)
    expect(store.current.value?.savedMatch).toBeNull()

    // 江西打到 1200 后切回吉安重打：结转 200，累计 700
    store.applyRoundOutcome({ result: round(), balance: 1200 })
    const switched = store.switchRegion('jian')
    expect(switched.ok).toBe(true)
    expect(switched.carriedToUnlockFunds).toBe(200)
    expect(switched.unlockFunds).toBe(700)
    expect(store.current.value?.progression.unlockFunds).toBe(700)
    expect(store.current.value?.balance).toBe(1000)

    // 吉安中途破产：余额 -50 + 存入 1150 = 1100，超出起始资金 100 照样结转；累计 800
    store.applyRoundOutcome({ result: round(), balance: -50, bankrupt: true })
    store.saveMatchProgress(savedMatch({ banked: [1150, 0, 0, 0], scores: [-50, 900, 1100, 920] }))
    const bankrupt = store.handleBankruptcy()
    expect(bankrupt.ok).toBe(true)
    expect(bankrupt.carriedToUnlockFunds).toBe(100)
    expect(bankrupt.unlockFunds).toBe(800)
    expect(store.current.value?.progression.unlockFunds).toBe(800)
    expect(store.current.value?.balance).toBe(1000)

    // 吉安新一季打到 1350 后重置本轮进度：结转 350，累计 1150
    store.applyRoundOutcome({ result: round(), balance: 1350 })
    const reset = store.resetRoundProgress()
    expect(reset.ok).toBe(true)
    expect(reset.carriedToUnlockFunds).toBe(350)
    expect(reset.unlockFunds).toBe(1150)
    expect(store.current.value?.progression.unlockFunds).toBe(1150)
    expect(store.current.value?.balance).toBe(1000)
  })

  it('switchRegion 可切回已通关赛区重打：新开一季、余额恢复起始资金、存档作废，解锁与成就保留', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('赛区重打', '1234')
    store.setCharacter('jizhou')
    // 还没到达江西：不能切
    expect(store.switchRegion('jiangxi')).toMatchObject({ ok: false })
    expect(store.switchRegion('jiangxi').error).toContain('还没到达')
    // 一路打到世界赛区
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '青原土鸡', isHuman: false, rank: 2 }], humanRank: 1 })
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '南昌拌粉', isHuman: false, rank: 2 }], humanRank: 1 })
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '北京烤鸭', isHuman: false, rank: 2 }], humanRank: 1 })
    expect(store.current.value?.progression.region).toBe('world')
    expect(store.current.value?.progression.season).toBe(4)
    // 中途打一局：有存档、余额 800、击败日本寿司解锁角色
    store.applyRoundOutcome({ result: round(), balance: 800, defeatedRivalNames: ['日本寿司'] })
    store.saveMatchProgress(savedMatch())
    expect(store.current.value?.savedMatch).not.toBeNull()
    expect(store.current.value?.progression.unlockedCharacters).toContain('w-japan')

    const switched = store.switchRegion('jian')
    expect(switched).toMatchObject({ ok: true, region: 'jian', newAchievements: [] })
    expect(switched.notice).toContain('吉安赛区')
    const profile = store.current.value!
    expect(profile.progression.region).toBe('jian')
    expect(profile.progression.season).toBe(5)
    expect(profile.progression.rivalPool).toHaveLength(12)
    expect(profile.progression.rivalPool).not.toContain('吉州薄酥')
    expect(profile.progression.highestRegion).toBe('world')
    expect(profile.progression.unlockedRegions).toEqual(['jian', 'jiangxi', 'china', 'world'])
    expect(profile.progression.championships).toMatchObject({ jian: 1, jiangxi: 1, china: 1 })
    expect(profile.progression.unlockedCharacters).toEqual(expect.arrayContaining(['jx-nanchang', 'cn-beijing', 'w-japan']))
    expect(profile.progression.achievements['champion-jian']).toBeGreaterThan(0)
    expect(profile.balance).toBe(1000)
    expect(profile.savedMatch).toBeNull()
    expect(profile.stats.netScore).toBe(0)
    // 已在该赛区：不能再切
    expect(store.switchRegion('jian').ok).toBe(false)

    // 随时能切回最高赛区（世界）：对手池重建为 11 位
    const back = store.switchRegion('world')
    expect(back.ok).toBe(true)
    expect(back.notice).toContain('切回世界赛区')
    expect(store.current.value?.progression.region).toBe('world')
    expect(store.current.value?.progression.rivalPool).toHaveLength(11)
    expect(store.current.value?.balance).toBe(1000)
  })

  it('破产状态下不能直接切换赛区：先点「重新开始」结算降级/重开', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('破产切区', '1234')
    store.setCharacter('jizhou')
    store.finishRegionSeason({ standings: [{ name: '吉州薄酥', isHuman: true, rank: 1 }, { name: '青原土鸡', isHuman: false, rank: 2 }], humanRank: 1 })
    expect(store.current.value?.progression.region).toBe('jiangxi')
    store.applyRoundOutcome({ result: round(), balance: 0, bankrupt: true })
    const blocked = store.switchRegion('jian')
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('重新开始')
    expect(store.current.value?.progression.region).toBe('jiangxi')
    // 正常「重新开始」结算破产：降级回吉安
    const bankrupt = store.handleBankruptcy()
    expect(bankrupt.ok).toBe(true)
    expect(store.current.value?.progression.region).toBe('jian')
  })

  it('本家破产重新入场：总资产 ≥ 起始资金才可入场，入场后余额 1000、剩余存入 = 总资产 − 1000，三家按换人规则对齐并存档', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('重新入场', '1234')
    store.setCharacter('jizhou')
    store.applyRoundOutcome({ result: round(), balance: -60, bankrupt: true })
    store.saveMatchProgress(savedMatch({
      scores: [-60, 900, 1100, 920],
      banked: [1200, 0, 0, 0],
    }))
    // 待选择重新入场仍算对局进行中：不能换角色
    expect(store.setCharacter('jishui')).toMatchObject({ ok: false, error: expect.stringContaining('对局进行中') })
    const result = store.reenterAfterBankruptcy()
    expect(result).toEqual({
      ok: true,
      total: 1140,
      balance: 1000,
      banked: 140,
      seats: [
        { name: '青原土鸡', balance: 900, banked: 0, rounds: 2 },
        { name: '吉水腐竹', balance: 1000, banked: 100, rounds: 2 },
        { name: '永丰霉鱼', balance: 920, banked: 0, rounds: 2 },
      ],
    })
    expect(store.current.value?.balance).toBe(1000)
    expect(store.current.value?.savedMatch).toMatchObject({
      scores: [1000, 900, 1000, 920],
      banked: [140, 0, 100, 0],
      rivalNames: ['青原土鸡', '吉水腐竹', '永丰霉鱼'],
    })
    await store.sync()
    expect(fake.peek('重新入场')).toMatchObject({
      balance: 1000,
      savedMatch: { scores: [1000, 900, 1000, 920], banked: [140, 0, 100, 0] },
    })
  })

  it('重新入场门槛：总资产不足 1000（负余额照扣）或没有待入场存档时拒绝，原状态保持不变', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('入场不足', '1234')
    expect(store.reenterAfterBankruptcy()).toMatchObject({ ok: false })
    store.applyRoundOutcome({ result: round(), balance: -300, bankrupt: true })
    store.saveMatchProgress(savedMatch({
      scores: [-300, 900, 1100, 920],
      banked: [1200, 0, 0, 0],
    }))
    const rejected = store.reenterAfterBankruptcy()
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('总资产不足')
    expect(store.current.value?.balance).toBe(-300)
    expect(store.current.value?.savedMatch?.scores[0]).toBe(-300)
    expect(store.current.value?.savedMatch?.banked[0]).toBe(1200)
    // 余额还够时也不能再次入场
    store.applyRoundOutcome({ result: round(), balance: 900 })
    expect(store.reenterAfterBankruptcy()).toMatchObject({ ok: false })
  })

  it('savedMatch 记录规则口径版本：新存档写当前版本，旧存档缺省为 0 并判定为过期', async () => {
    const fake = createFakeCloudApi()
    const store = makeStore(memoryStorage(), fake)
    await store.register('规则版本', '1234')
    store.saveMatchProgress(savedMatch())
    expect(store.current.value?.savedMatch?.rulesVersion).toBe(TABLE_RULES_VERSION)
    expect(isSavedMatchRulesOutdated(store.current.value?.savedMatch)).toBe(false)
    await store.sync()

    // 云端旧存档没有 rulesVersion：读入时保留为 0（旧版 v1），由页面提示并按新口径清档重开。
    const legacyFake = createFakeCloudApi()
    await legacyFake.seed({
      username: '老规则', password: '1234', characterId: 'wanan', balance: 100, baseAmount: 1,
      stats: { rounds: 3, wins: 1, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: { ...savedMatch(), updatedAt: 1, rulesVersion: undefined as unknown as number },
      createdAt: 1, lastLoginAt: 1,
    })
    const legacyStore = makeStore(memoryStorage(), legacyFake)
    expect(await legacyStore.login('老规则', '1234')).toEqual({ ok: true })
    expect(legacyStore.current.value?.savedMatch?.rulesVersion).toBe(0)
    expect(isSavedMatchRulesOutdated(legacyStore.current.value?.savedMatch)).toBe(true)
    expect(isSavedMatchRulesOutdated(null)).toBe(false)
  })

  it('cloud resetEpoch newer than local silently adopts cloud progress instead of prompting a conflict', async () => {
    const fake = createFakeCloudApi()
    const a = makeStore(memoryStorage(), fake)
    await a.register('雀友一号', '1234')
    a.applyRoundOutcome({ result: round(), balance: 980 })
    await a.sync()
    expect(a.current.value?.stats.rounds).toBe(1)
    const staleRev = a.current.value?.rev
    expect(staleRev).toBeGreaterThan(0)

    // 云端被整体重置（运维重置账号）：干净档案 + resetEpoch 1，rev 继续前进
    await fake.seed({
      username: '雀友一号', password: '1234', characterId: 'jizhou', balance: 1000, baseAmount: 1,
      stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 }, savedMatch: null,
      progression: defaultProgression('jizhou'), createdAt: 1, lastLoginAt: 1, resetEpoch: 1,
    })
    const resetter = makeStore(memoryStorage(), fake)
    await resetter.login('雀友一号', '1234')
    expect(resetter.current.value?.resetEpoch).toBe(1)
    resetter.applyRoundOutcome({ result: round(), balance: 1012 })
    await resetter.sync()

    // A 端仍拿着重置前的旧草稿同步 → 服务端 409，但云端 resetEpoch 更大 → 自动载入云端，不弹冲突框
    a.applyRoundOutcome({ result: round(), balance: 900 })
    await a.sync()
    expect(a.syncStatus.value).toBe('idle')
    expect(a.conflict.value).toBeNull()
    expect(a.dirty.value).toBe(false)
    expect(a.current.value?.balance).toBe(1012)
    expect(a.current.value?.stats.rounds).toBe(1)
    expect(a.current.value?.resetEpoch).toBe(1)
    expect(a.consumeNotice()).toContain('重置')
    expect(fake.peek('雀友一号')).toMatchObject({ balance: 1012, stats: { rounds: 1 } })
  })

  it('cloudSynced 只在档案与云端确认一致后为 true（本地改动、离线、冲突期间为 false）', async () => {
    const fake = createFakeCloudApi()
    const a = makeStore(memoryStorage(), fake)
    await a.register('同步标记', '1234')
    expect(a.cloudSynced.value).toBe(true)

    a.applyRoundOutcome({ result: round(), balance: 980 })
    expect(a.cloudSynced.value).toBe(false)
    await a.sync()
    expect(a.cloudSynced.value).toBe(true)

    // 另一台设备推进云端，A 端待同步改动触发冲突：冲突期间不得判定档案与云端一致
    const b = makeStore(memoryStorage(), fake)
    await b.login('同步标记', '1234')
    b.applyRoundOutcome({ result: round(), balance: 1000 })
    await b.sync()
    a.applyRoundOutcome({ result: round(), balance: 960 })
    await a.sync()
    expect(a.conflict.value).not.toBeNull()
    expect(a.cloudSynced.value).toBe(false)
    a.resolveConflict('cloud')
    expect(a.cloudSynced.value).toBe(true)
    expect(a.current.value?.balance).toBe(1000)

    // 离线保存失败：本机有未同步改动，同样视为未与云端一致
    fake.setOffline(true)
    a.applyRoundOutcome({ result: round(), balance: 990 })
    await a.sync()
    expect(a.syncStatus.value).toBe('offline')
    expect(a.cloudSynced.value).toBe(false)
  })

  it('启动缓存里是旧版本存档、云端已是新版本时以云端为准，不把云端存档清掉（2026-12-27 事故回归）', async () => {
    const fake = createFakeCloudApi()
    const storage = memoryStorage()
    const first = makeStore(storage, fake)
    await first.register('回档防护', '1234')
    first.saveMatchProgress(savedMatch({ rulesVersion: TABLE_RULES_VERSION, round: 82 }))
    await first.sync()

    // 事故现场：本机缓存里还留着旧版本号（0）的同一份存档，云端则是当前版本的档案
    const stateKey = 'cobfeel_cloud_state_v1'
    const cached = JSON.parse(storage.dump()[stateKey])
    cached.profile.savedMatch.rulesVersion = 0
    cached.profile.stats.rounds = 325
    storage.setItem(stateKey, JSON.stringify(cached))

    // 重开页面（新 store 读本地缓存）：同步完成前 cloudSynced 为 false，页面不会判定旧档并清档
    const reloaded = makeStore(storage, fake)
    expect(reloaded.current.value?.savedMatch?.rulesVersion).toBe(0)
    expect(reloaded.cloudSynced.value).toBe(false)

    await reloaded.ready
    expect(reloaded.cloudSynced.value).toBe(true)
    // 云端第 82 局原样保留，本机旧缓存被云端新档覆盖
    expect(fake.peek('回档防护')?.savedMatch?.round).toBe(82)
    expect(reloaded.current.value?.savedMatch?.round).toBe(82)
    expect(reloaded.current.value?.savedMatch?.rulesVersion).toBe(TABLE_RULES_VERSION)
    expect(reloaded.current.value?.savedMatch?.rivalNames).toEqual(savedMatch().rivalNames)
    expect(reloaded.current.value?.stats.rounds).toBe(0)
  })
})
