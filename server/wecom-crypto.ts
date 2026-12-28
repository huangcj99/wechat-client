import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { XMLParser } from 'fast-xml-parser'

const parser = new XMLParser({
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  ignoreAttributes: true,
})

export function parseXml(xml: string): Record<string, string> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持包含 DTD 的 XML。')
  const parsed = parser.parse(xml) as { xml?: Record<string, unknown> }
  if (!parsed.xml || typeof parsed.xml !== 'object') throw new Error('XML 格式无效。')
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed.xml)) {
    if (typeof value === 'string' || typeof value === 'number') result[key] = String(value)
  }
  return result
}

export function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

function aesKey(encoding: string) {
  if (!/^[A-Za-z0-9+/]{43}$/.test(encoding)) throw new Error('EncodingAESKey 必须是 43 位字符。')
  return Buffer.from(encoding + '=', 'base64')
}

export function signature(token: string, timestamp: string, nonce: string, encrypted: string) {
  return createHash('sha1').update([token, timestamp, nonce, encrypted].sort().join('')).digest('hex')
}

export function decryptWecom(
  config: { token: string; encodingAESKey: string; corpId: string },
  query: { signature: string; timestamp: string; nonce: string },
  encrypted: string,
): string {
  const expected = signature(config.token, query.timestamp, query.nonce, encrypted)
  if (!safeEqual(expected, query.signature)) throw new Error('企业微信回调签名无效。')
  const key = aesKey(config.encodingAESKey)
  const decipher = createDecipheriv('aes-256-cbc', key, key.subarray(0, 16))
  decipher.setAutoPadding(false)
  const padded = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()])
  const pad = padded[padded.length - 1]
  if (!pad || pad > 32 || pad > padded.length) throw new Error('企业微信回调数据无效。')
  for (let i = padded.length - pad; i < padded.length; i++) {
    if (padded[i] !== pad) throw new Error('企业微信回调填充无效。')
  }
  const plain = padded.subarray(0, padded.length - pad)
  if (plain.length < 20) throw new Error('企业微信回调数据无效。')
  const len = plain.readUInt32BE(16)
  if (20 + len > plain.length) throw new Error('企业微信回调长度无效。')
  if (plain.subarray(20 + len).toString('utf8') !== config.corpId) throw new Error('企业微信回调的企业 ID 不匹配。')
  return plain.subarray(20, 20 + len).toString('utf8')
}

export function encryptWecom(message: string, encodingAESKey: string, corpId: string): string {
  const key = aesKey(encodingAESKey)
  const body = Buffer.from(message)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(body.length)
  const data = Buffer.concat([randomBytes(16), len, body, Buffer.from(corpId)])
  const pad = 32 - (data.length % 32)
  const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16))
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(Buffer.concat([data, Buffer.alloc(pad, pad)])), cipher.final()]).toString('base64')
}
