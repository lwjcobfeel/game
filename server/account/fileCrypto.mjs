// 账号数据落盘加密（AES-256-GCM，WebCrypto，无第三方依赖）。
// 目的：accounts.json / sessions.json 及其每日备份即使单独泄露（拷走、误挂静态目录、快照外流），
//       没有独立保存的密钥文件也解不出密码哈希与登录令牌。
// 文件格式：{"v":1,"alg":"A256GCM","iv":"<b64>","data":"<b64 密文+认证标签>"}
// 兼容旧明文：open() 遇到非信封格式的原样返回，由调用方在启动时重新加密写回。

const ENVELOPE_VERSION = 1
const ALG = 'A256GCM'
const IV_BYTES = 12

function bytesToBase64(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(text) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

/** 解析密钥文件内容：64 位十六进制或 base64 的 32 字节。非法返回 null。 */
export function parseKeyMaterial(text) {
  const trimmed = String(text ?? '').trim()
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return hexToBytes(trimmed.toLowerCase())
  try {
    const bytes = base64ToBytes(trimmed)
    return bytes.length === 32 ? bytes : null
  } catch {
    return null
  }
}

export function generateKeyHex() {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * @param {Uint8Array} keyBytes 32 字节 AES-256 密钥
 */
export async function createFileCipher(keyBytes) {
  if (!(keyBytes instanceof Uint8Array) || keyBytes.length !== 32) throw new Error('file cipher key must be 32 bytes')
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto subtle is required for file encryption')
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt'])

  async function seal(plaintext) {
    const iv = new Uint8Array(IV_BYTES)
    globalThis.crypto.getRandomValues(iv)
    const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(String(plaintext)))
    return JSON.stringify({
      v: ENVELOPE_VERSION,
      alg: ALG,
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(ciphertext)),
    })
  }

  function isEnvelope(raw) {
    return Boolean(raw && typeof raw === 'object' && raw.v === ENVELOPE_VERSION && raw.alg === ALG && typeof raw.iv === 'string' && typeof raw.data === 'string')
  }

  /** 解密信封格式文本；仍是明文（旧文件）则原样返回。信封格式但解不开（密钥不对/被改）抛错。 */
  async function open(text) {
    const content = String(text ?? '')
    let parsed
    try {
      parsed = JSON.parse(content)
    } catch {
      return content
    }
    if (!isEnvelope(parsed)) return content
    const iv = base64ToBytes(parsed.iv)
    if (iv.length !== IV_BYTES) throw new Error('encrypted file has invalid iv')
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, base64ToBytes(parsed.data))
    return new TextDecoder().decode(plain)
  }

  return { seal, open, isEnvelope }
}
