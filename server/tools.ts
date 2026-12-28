import { z } from 'zod'
import type { Workspace } from './workspace.ts'

interface Tool {
  description: string
  schema: z.ZodRawShape
  readOnly?: boolean
  run: (args: Record<string, unknown>) => unknown
}

export function agentTools(w: Workspace): Record<string, Tool> {
  const limit = z.number().int().min(1).max(200).optional()
  const publicConversation = (id: string) => {
    const c = w.conversation(id, true)
    const { contextToken: _context, composerDraft: _draft, composerQuote: _quote, ...rest } = c
    void _context
    void _draft
    void _quote
    return rest
  }
  const sources = () => w.data.accounts.filter(a => a.aiAccess).map(a => a.id)

  return {
    list_accounts: {
      description: '列出允许 AI 访问的微信和企业微信账号。',
      schema: {}, readOnly: true,
      run: () => w.data.accounts.filter(a => a.aiAccess).map(a => ({
        id: a.id, name: a.name, platform: a.platform, connector: a.connector, enabled: a.enabled,
      })),
    },
    list_conversations: {
      description: '列出已授权账号中的会话，可按账号筛选。',
      schema: { accountId: z.string().optional(), limit }, readOnly: true,
      run: args => {
        if (args.accountId && !w.account(args.accountId).aiAccess) throw new Error('AI 无权访问此账号。')
        return w.data.conversations
          .filter(c => w.visible(c) && (!args.accountId || c.accountId === args.accountId))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, Number(args.limit ?? 50))
          .map(c => publicConversation(c.id))
      },
    },
    get_messages: {
      description: '读取指定会话的消息，按时间从早到晚返回。',
      schema: {
        conversationId: z.string(),
        limit,
        before: z.number().optional().describe('仅返回此毫秒时间戳之前的消息'),
      },
      readOnly: true,
      run: args => {
        const c = w.conversation(args.conversationId, true)
        return w.data.messages
          .filter(m => m.conversationId === c.id && (args.before === undefined || m.timestamp < Number(args.before)))
          .sort((a, b) => a.timestamp - b.timestamp)
          .slice(-Number(args.limit ?? 50))
      },
    },
    search_messages: {
      description: '在所有已授权账号中搜索消息。',
      schema: { query: z.string().min(1).max(300), accountId: z.string().optional(), limit },
      readOnly: true,
      run: args => {
        const q = String(args.query).toLowerCase()
        return w.data.messages.filter(m => w.visible(m)
          && (!args.accountId || m.accountId === args.accountId)
          && `${m.sender}\n${m.content}`.toLowerCase().includes(q))
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, Number(args.limit ?? 50))
      },
    },
    create_reply_draft: {
      description: '为指定会话创建回复草稿。草稿必须由用户在 Mac 应用中确认后才会发送。',
      schema: { conversationId: z.string(), content: z.string().min(1).max(6000) },
      run: args => w.createDraft(args, '外部 Agent', true),
    },
    list_reply_drafts: {
      description: '查看回复草稿及其发送状态。',
      schema: {}, readOnly: true,
      run: () => w.data.drafts.filter(d => {
        const c = w.data.conversations.find(c => c.id === d.conversationId)
        return c && w.visible(c)
      }),
    },
    list_tasks: {
      description: '列出工作待办。',
      schema: { includeDone: z.boolean().optional() }, readOnly: true,
      run: args => w.data.tasks.filter(t => w.visible(t) && (args.includeDone === true || !t.done)),
    },
    create_task: {
      description: '创建工作待办。',
      schema: {
        title: z.string().min(1).max(300),
        notes: z.string().max(10000).optional(),
        priority: z.enum(['high', 'normal', 'low']).optional(),
        due: z.string().optional().describe('YYYY-MM-DD'),
        conversationId: z.string().optional(),
      },
      run: args => {
        const task = w.saveTask(args, true)
        task.sourceAccountIds = args.conversationId ? [w.conversation(args.conversationId, true).accountId] : sources()
        w.store.save()
        return task
      },
    },
    update_task: {
      description: '更新或完成工作待办。',
      schema: {
        id: z.string(),
        title: z.string().min(1).max(300).optional(),
        notes: z.string().max(10000).optional(),
        priority: z.enum(['high', 'normal', 'low']).optional(),
        due: z.string().optional(),
        done: z.boolean().optional(),
      },
      run: args => {
        const task = w.saveTask(args, true)
        task.sourceAccountIds = [...new Set([...(task.sourceAccountIds ?? []), ...sources()])]
        w.store.save()
        return task
      },
    },
    list_notes: {
      description: '读取工作笔记。',
      schema: { query: z.string().optional() }, readOnly: true,
      run: args => w.data.notes.filter(n => w.visible(n) && (!args.query || `${n.title}\n${n.content}`.toLowerCase().includes(String(args.query).toLowerCase()))),
    },
    create_note: {
      description: '保存工作笔记，例如会议纪要、日报或项目记录。',
      schema: {
        title: z.string().min(1).max(300),
        content: z.string().max(30000),
        conversationId: z.string().optional(),
      },
      run: args => {
        const note = w.saveNote(args, true)
        note.sourceAccountIds = args.conversationId ? [w.conversation(args.conversationId, true).accountId] : sources()
        w.store.save()
        return note
      },
    },
  }
}

export function callTool(w: Workspace, name: string, input: unknown) {
  const tools = agentTools(w)
  if (!Object.hasOwn(tools, name)) throw new Error('找不到此工具。')
  const tool = tools[name]
  const args = z.object(tool.schema).strict().parse(input ?? {}) as Record<string, unknown>
  const result = tool.run(args)
  if (!tool.readOnly) {
    w.store.log('外部 Agent', name)
    w.store.save()
  }
  return result
}
