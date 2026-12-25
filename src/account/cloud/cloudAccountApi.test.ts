import { describe, expect, it } from 'vitest'
import { CLIENT_SCHEMA_VERSION, createCloudAccountApi, type CloudAccountApi, type CloudSaveSnapshot } from './cloudAccountApi'
import type { LocalAccountProfile } from '../local/localAccountStore'
import { defaultProgression } from '../../game/core/local/regionProgression'

const profile: LocalAccountProfile = {
  username: '雀友一号',
  characterId: '',
  balance: 1500,
  baseAmount: 1,
  stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
  savedMatch: null,
  progression: defaultProgression(''),
  createdAt: 1,
  lastLoginAt: 1,
  rev: 1,
}

const snapshot: CloudSaveSnapshot = {
  balance: 1512,
  characterId: 'wanan',
  baseAmount: 1,
  stats: { rounds: 3, wins: 1, netScore: 12, bankruptcies: 0, clears: 0 },
  savedMatch: null,
  progression: defaultProgression('wanan'),
}

interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

function makeFetch(responder: (call: RecordedCall) => { json?: () => Promise<unknown>; throws?: boolean }) {
  const calls: RecordedCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    const reply = responder(call)
    if (reply.throws) throw new Error('socket hang up')
    return { json: reply.json ?? (async () => ({})) } as Response
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('cloudAccountApi', () => {
  it('POSTs JSON to /api/account/register and returns the server payload', async () => {
    const { fetchImpl, calls } = makeFetch(() => ({ json: async () => ({ ok: true, token: 't1', profile }) }))
    const api: CloudAccountApi = createCloudAccountApi(fetchImpl)

    const result = await api.register('雀友一号', '1234')
    expect(result).toEqual({ ok: true, token: 't1', profile })
    expect(calls[0].url).toBe('/api/account/register')
    expect(calls[0].method).toBe('POST')
    expect(calls[0].headers['Content-Type']).toBe('application/json')
    expect(calls[0].body).toEqual({ username: '雀友一号', password: '1234', clientSchema: CLIENT_SCHEMA_VERSION })
    expect(calls[0].headers.Authorization).toBeUndefined()
  })

  it('sends the bearer token on authed calls, uses GET for me() and submits whole snapshots with baseRev', async () => {
    const { fetchImpl, calls } = makeFetch((call) => ({
      json: async () => (call.url.endsWith('/save') ? { ok: true, profile: { ...profile, ...snapshot, rev: 4 } } : { ok: true, profile }),
    }))
    const api = createCloudAccountApi(fetchImpl)

    await api.me('tok123')
    expect(calls[0].method).toBe('GET')
    expect(calls[0].url).toBe('/api/account/me')
    expect(calls[0].headers.Authorization).toBe('Bearer tok123')
    expect(calls[0].body).toBeUndefined()

    const saved = await api.save('tok123', 3, snapshot)
    expect(saved.ok).toBe(true)
    expect(saved.profile?.rev).toBe(4)
    expect(calls[1].method).toBe('POST')
    expect(calls[1].url).toBe('/api/account/save')
    expect(calls[1].headers.Authorization).toBe('Bearer tok123')
    expect(calls[1].body).toEqual({ baseRev: 3, profile: snapshot, clientSchema: CLIENT_SCHEMA_VERSION })

    await api.logout('tok123')
    expect(calls[2].url).toBe('/api/account/logout')
    expect(calls[2].headers.Authorization).toBe('Bearer tok123')
  })

  it('passes a 409 conflict through with the cloud profile untouched', async () => {
    const cloud: LocalAccountProfile = { ...profile, balance: 1200, rev: 9 }
    const { fetchImpl } = makeFetch(() => ({
      json: async () => ({ ok: false, code: 'conflict', error: '云端进度已在其他设备更新，请选择保留哪一份', profile: cloud }),
    }))
    const api = createCloudAccountApi(fetchImpl)

    const result = await api.save('tok123', 3, snapshot)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('conflict')
    expect(result.profile?.balance).toBe(1200)
    expect(result.profile?.rev).toBe(9)
  })

  it('maps thrown network errors and non-JSON responses to stable error codes', async () => {
    const offlineApi = createCloudAccountApi(makeFetch(() => ({ throws: true })).fetchImpl)
    const offline = await offlineApi.login('雀友一号', '1234')
    expect(offline).toMatchObject({ ok: false, code: 'network' })
    expect(offline.error).toContain('连不上')

    const htmlApi = createCloudAccountApi(makeFetch(() => ({ json: async () => { throw new Error('Unexpected token <') } })).fetchImpl)
    const bad = await htmlApi.login('雀友一号', '1234')
    expect(bad).toMatchObject({ ok: false, code: 'bad_response' })

    const wrongShapeApi = createCloudAccountApi(makeFetch(() => ({ json: async () => ({ hello: 1 }) })).fetchImpl)
    expect((await wrongShapeApi.login('雀友一号', '1234')).code).toBe('bad_response')

    const businessApi = createCloudAccountApi(makeFetch(() => ({ json: async () => ({ ok: false, code: 'no_account', error: '没有这个账号，先注册一个吧' }) })).fetchImpl)
    expect(await businessApi.login('没这人', '1234')).toEqual({ ok: false, code: 'no_account', error: '没有这个账号，先注册一个吧' })

    const limitedApi = createCloudAccountApi(makeFetch(() => ({ json: async () => ({ ok: false, code: 'rate_limited', error: '操作太频繁，请 30 秒后再试', retryAfter: 30 }) })).fetchImpl)
    const limited = await limitedApi.login('雀友一号', '1234')
    expect(limited).toMatchObject({ ok: false, code: 'rate_limited', retryAfter: 30 })
  })
})
