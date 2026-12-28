import { createHmac } from 'node:crypto'
import type { Data } from '../shared/types.ts'
import { partition } from './local-storage.ts'
import type { Workspace } from './workspace.ts'
import { safeEqual } from './wecom-crypto.ts'

export function accountAgentToken(w: Workspace, accountId: string) {
  const digest = createHmac('sha256', w.data.settings.externalToken).update(`account-agent:${accountId}`).digest('base64url')
  return `${accountId}.${digest}`
}

export function findAgentAccount(w: Workspace, token: string): string | undefined {
  for (const a of w.data.accounts) {
    if (safeEqual(token, accountAgentToken(w, a.id))) return a.id
  }
  return undefined
}

// 为外部 Agent 提供只能访问一个账号的工作区视图。
export function scopedWorkspace(w: Workspace, accountId: string): Workspace {
  const allowed = () => {
    const a = w.data.accounts.find(x => x.id === accountId)
    if (!a?.aiAccess) throw new Error('AI 无权访问此账号。')
  }
  const data = (): Data => {
    const a = w.data.accounts.find(x => x.id === accountId)
    const part = a?.aiAccess ? partition(w.data).accounts.get(accountId) : undefined
    return {
      ...w.data,
      accounts: part ? [part.account] : [],
      conversations: part?.conversations ?? [],
      messages: part?.messages ?? [],
      tasks: part?.tasks ?? [],
      notes: part?.notes ?? [],
      drafts: part?.drafts ?? [],
      agentChat: [],
      audit: [],
      importedFiles: {},
      attachmentSources: {},
    }
  }
  const conversation = (id: unknown, ai = false) => {
    allowed()
    const c = w.conversation(id, ai)
    if (c.accountId !== accountId) throw new Error('AI 无权访问此账号。')
    return c
  }
  const visible = (item: { accountId?: string; sourceAccountIds?: string[] }) => {
    const a = w.data.accounts.find(x => x.id === accountId)
    if (!a?.aiAccess) return false
    const ids = [...(item.accountId ? [item.accountId] : []), ...(item.sourceAccountIds ?? [])]
    return ids.length > 0 && ids.every(id => id === accountId)
  }

  const overrides: Record<string, unknown> = {
    account(id: unknown) {
      allowed()
      if (id !== accountId) throw new Error('AI 无权访问此账号。')
      return w.account(id)
    },
    conversation,
    visible,
    createDraft(input: Record<string, unknown>, source: string, ai = false) {
      conversation(input.conversationId, true)
      return w.createDraft(input, source, ai)
    },
    saveTask(input: Record<string, unknown>, ai = false) {
      allowed()
      const current = data()
      if (input.id && !current.tasks.some(t => t.id === input.id)) throw new Error('AI 无权访问此待办。')
      if (input.conversationId) conversation(input.conversationId, true)
      if (input.accountId && input.accountId !== accountId) throw new Error('AI 无权访问此账号。')
      const task = w.saveTask({ ...input, ...(!input.conversationId && !input.id ? { accountId } : {}) }, ai)
      return task
    },
    saveNote(input: Record<string, unknown>, ai = false) {
      allowed()
      if (input.id && !data().notes.some(n => n.id === input.id)) throw new Error('AI 无权访问此笔记。')
      if (input.conversationId) conversation(input.conversationId, true)
      const note = w.saveNote(input, ai)
      if (!note.accountId && !note.conversationId) note.accountId = accountId
      return note
    },
  }

  return new Proxy(w, {
    get(target, property) {
      if (property === 'data') return data()
      if (typeof property === 'string' && Object.hasOwn(overrides, property)) return overrides[property]
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
