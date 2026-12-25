import test from 'node:test'
import assert from 'node:assert/strict'
import { createFileCipher, generateKeyHex, parseKeyMaterial } from './fileCrypto.mjs'

test('parseKeyMaterial accepts 64-char hex or base64 32 bytes and rejects garbage', () => {
  const hex = generateKeyHex()
  assert.equal(parseKeyMaterial(hex).length, 32)
  const b64 = Buffer.from(parseKeyMaterial(hex)).toString('base64')
  assert.equal(parseKeyMaterial(b64).length, 32)
  assert.equal(parseKeyMaterial('short'), null)
  assert.equal(parseKeyMaterial('z'.repeat(64)), null)
})

test('seal/open round-trips, uses a random IV, and legacy plaintext passes through', async () => {
  const key = parseKeyMaterial(generateKeyHex())
  const cipher = await createFileCipher(key)
  const plain = JSON.stringify({ accounts: { a: { balance: 1000 } } })
  const first = await cipher.seal(plain)
  const second = await cipher.seal(plain)
  assert.notEqual(first, second)
  const envelope = JSON.parse(first)
  assert.equal(envelope.v, 1)
  assert.equal(envelope.alg, 'A256GCM')
  assert.equal(first.includes('balance'), false)
  assert.equal(await cipher.open(first), plain)
  assert.equal(await cipher.open(second), plain)
  // 旧明文原样返回
  assert.equal(await cipher.open(plain), plain)
  // 密钥不对 / 内容被改：抛错（不能当明文吞掉）
  const wrong = await createFileCipher(parseKeyMaterial(generateKeyHex()))
  await assert.rejects(() => wrong.open(first))
  const tampered = JSON.stringify({ ...envelope, data: envelope.data.slice(0, -4) + 'AAAA' })
  await assert.rejects(() => cipher.open(tampered))
})
