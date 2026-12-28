import { saveComposer } from './api'

export interface ComposerValue {
  content: string
  quote: string
}

interface Entry {
  id: string
  demo: boolean
  value: ComposerValue
  dirty: boolean
}

const entries = new Map<string, Entry>()
const key = (demo: boolean, id: string) => `${demo ? 'demo' : 'real'}:${id}`
let running: Promise<void> | null = null
let report: ((message: string, error?: boolean) => void) | undefined
const client = Math.random().toString(36).slice(2) + Date.now().toString(36)
let sequence = 0

export function getComposer(demo: boolean, id: string): ComposerValue | undefined {
  return entries.get(key(demo, id))?.value
}

export function setComposer(demo: boolean, id: string, value: ComposerValue, notify: (message: string, error?: boolean) => void) {
  report = notify
  entries.set(key(demo, id), { id, demo, value, dirty: true })
  void flushComposer()
}

export function flushComposer(): Promise<void> {
  if (running) return running
  running = (async () => {
    // 合并连续输入，并按顺序保存，避免较早的内容覆盖最新草稿。
    while (true) {
      const entry = [...entries.values()].find(e => e.dirty)
      if (!entry) break
      entry.dirty = false
      try {
        await saveComposer(entry.demo, { id: entry.id, ...entry.value, client, sequence: ++sequence })
      } catch (e) {
        report?.(`草稿保存失败：${(e as Error).message}`, true)
      }
    }
  })().finally(() => {
    running = null
    if ([...entries.values()].some(e => e.dirty)) void flushComposer()
  })
  return running
}

export function forgetComposer(demo: boolean, id?: string) {
  for (const [k, e] of entries) {
    if (e.demo === demo && (id === undefined || e.id === id)) entries.delete(k)
  }
}

window.addEventListener('pagehide', () => {
  for (const entry of entries.values()) {
    if (!entry.dirty) continue
    entry.dirty = false
    void saveComposer(entry.demo, { id: entry.id, ...entry.value, client, sequence: ++sequence }).catch(() => {})
  }
})
