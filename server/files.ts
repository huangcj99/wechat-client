import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import type { Account } from '../shared/types.ts'

export const md5 = (value: string | Buffer) => createHash('md5').update(value).digest('hex')

export function within(parent: string, child: string) {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))
}

export function canonical(file: string): string {
  let current = path.resolve(file)
  const rest: string[] = []
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current)
    if (parent === current) break
    rest.unshift(path.basename(current))
    current = parent
  }
  return path.join(fs.realpathSync(current), ...rest)
}

export function isOfficialPath(file: string) {
  const candidates = [path.resolve(file), canonical(file)]
  const home = os.homedir()
  return candidates.some(candidate => {
    const lower = candidate.toLowerCase()
    if (/(^|[\\/])(com\.tencent\.(xinwechat|wechat|weworkmac|wecom|wxwork)[^\\/]*|5a4re8sf68\.com\.tencent\.[^\\/]*|88l2q4487u\.com\.tencent\.[^\\/]*|\.xwechat|\.xwechat_files)([\\/]|$)/.test(lower)) return true
    return [
      path.join(home, 'Documents', 'xwechat_files'),
      path.join(home, 'Documents', 'WXWork'),
      path.join(home, 'Documents', 'WeChat Files'),
      path.join(home, 'xwechat_files'),
      path.join(home, 'Library', 'Application Support', 'com.tencent.xinWeChat'),
    ].some(root => within(root, candidate) || within(canonical(root), candidate))
  })
}

export function assertIndependentPath(file: string) {
  if (isOfficialPath(file)) {
    throw new Error('此目录属于官方微信或企业微信。请选择本应用专用的目录，以保持官方客户端的数据不变。')
  }
}

export function accountRelativeDir(a: Pick<Account, 'id' | 'platform'>) {
  const digest = md5(a.id)
  if (a.platform === 'wecom') return path.join('WeWorkMac', 'Profiles', digest)
  const compact = a.id.replace(/[^a-zA-Z0-9]/g, '')
  const id = compact && compact.length <= 80 ? compact : digest
  // 使用完整哈希后缀，避免不同账号标识清理后发生冲突。
  return path.join('xwechat_files', `wxid_${id}_${digest.slice(0, 8)}`)
}

function exists(file: string) {
  try { fs.lstatSync(file); return true } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}

export function safePath(root: string, relative: string, createParent = false): string {
  if (path.isAbsolute(relative)) throw new Error('存储路径无效。')
  const base = path.resolve(root)
  const target = path.resolve(base, relative)
  if (!within(base, target)) throw new Error('存储路径超出了当前账号目录。')
  const parts = path.relative(base, target).split(path.sep).filter(Boolean)
  let current = base
  for (let i = -1; i < parts.length; i++) {
    if (i >= 0) current = path.join(current, parts[i])
    if (exists(current)) {
      const st = fs.lstatSync(current)
      if (st.isSymbolicLink()) throw new Error(`存储路径不能是符号链接：${current}`)
      if (i < parts.length - 1 && !st.isDirectory()) throw new Error(`存储路径不是目录：${current}`)
      if (st.isFile() && st.nlink > 1) throw new Error(`存储文件不能是硬链接：${current}`)
    } else if (createParent && i < parts.length - 1) {
      fs.mkdirSync(current, { mode: 0o700 })
    }
  }
  return target
}

export function ensureDir(root: string, relative = '.') {
  const dir = safePath(root, relative, true)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) throw new Error(`存储路径不是目录：${dir}`)
  return dir
}

export function atomicWrite(file: string, content: string | Buffer, durable = false) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, content)
      if (durable) fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export function writeIn(root: string, relative: string, content: string | Buffer, durable = false) {
  const file = safePath(root, relative, true)
  atomicWrite(file, content, durable)
  return file
}

export function removeIn(root: string, relative: string) {
  if (!fs.existsSync(root)) return
  // 删除符号链接本身，不跟随链接。
  const parent = path.dirname(relative)
  const parentPath = safePath(root, parent)
  const target = path.join(parentPath, path.basename(relative))
  if (path.resolve(target) === path.resolve(root)) throw new Error('不能删除存储根目录。')
  fs.rmSync(target, { recursive: true, force: true })
}

function accountKey(key: Buffer, accountId: string) {
  return Buffer.from(hkdfSync('sha256', key, Buffer.from('wechat-workbench-storage-v2'), Buffer.from(accountId), 32))
}

export function encryptAccount(key: Buffer, accountId: string, purpose: string, content: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', accountKey(key, accountId), iv)
  cipher.setAAD(Buffer.from(`${accountId}\0${purpose}`))
  const encrypted = Buffer.concat([cipher.update(content), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}

export function decryptAccount(key: Buffer, accountId: string, purpose: string, content: Buffer) {
  const decipher = createDecipheriv('aes-256-gcm', accountKey(key, accountId), content.subarray(0, 12))
  decipher.setAAD(Buffer.from(`${accountId}\0${purpose}`))
  decipher.setAuthTag(content.subarray(12, 28))
  return Buffer.concat([decipher.update(content.subarray(28)), decipher.final()])
}

export function safeFilename(name: string) {
  let value = name.replace(/\\/g, '/').split('/').pop() || ''
  value = [...value].filter(ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127).join('')
  value = value.replace(/[<>:"|?*]/g, '_').replace(/^\.+/, '').trim()
  if (!value) value = 'file.bin'
  const ext = path.extname(value)
  const suffix = Buffer.byteLength(ext) <= 16 ? ext : ''
  let base = suffix ? value.slice(0, -suffix.length) : value
  while (Buffer.byteLength(base) > 140) base = Array.from(base).slice(0, -1).join('')
  return (base || 'file') + suffix
}

export function monthOf(timestamp: number) {
  const d = new Date(timestamp)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
