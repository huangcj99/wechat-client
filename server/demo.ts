import type { Account, Data } from '../shared/types.ts'
import { emptyData, uid } from './store.ts'

export function demoData(): Data {
  const d = emptyData()
  const now = Date.now()
  const accounts: [string, Account['platform']][] = [
    ['工作微信', 'wechat'],
    ['客户微信', 'wechat'],
    ['产品团队', 'wecom'],
    ['深圳分公司', 'wecom'],
  ]
  d.accounts = accounts.map(([name, platform], i) => ({
    id: `demo-account-${i + 1}`,
    name,
    platform,
    connector: 'local',
    enabled: true,
    aiAccess: true,
    autoProcess: false,
    config: {},
    createdAt: now,
  }))
  const chats: {
    account: number
    title: string
    group?: boolean
    unread: number
    minutes: number
    messages: [string, string, 'in' | 'out'][]
  }[] = [
    {
      account: 2, title: '新版本发布小组', group: true, unread: 2, minutes: 3,
      messages: [
        ['周宁', '新版本的测试已经完成了，主要流程都没有问题。', 'in'],
        ['我', '好的，发布说明和回滚方案准备好了吗？', 'out'],
        ['周宁', '发布说明已经写完初稿。需要你今天下午 4 点前确认一下文案。', 'in'],
        ['陈默', '我这边可以安排明天上午 10 点发布，回滚方案也已经整理到项目文档里了。', 'in'],
      ],
    },
    {
      account: 0, title: '林悦', unread: 1, minutes: 8,
      messages: [
        ['林悦', '上次沟通的合作方案，我们内部讨论过了，整体方向可以。', 'in'],
        ['我', '太好了，你们对交付时间有什么要求？', 'out'],
        ['林悦', '希望第一阶段在下周三前交付。能把详细的报价和排期发我一份吗？', 'in'],
      ],
    },
    {
      account: 3, title: '深圳办公室行政', unread: 1, minutes: 22,
      messages: [
        ['许安', '提醒一下，本周五下午 3 点有季度复盘会议，地点在 12 楼会议室。', 'in'],
        ['许安', '请提前准备一份本季度的项目进展，控制在三页以内。', 'in'],
      ],
    },
    {
      account: 1, title: '赵启明 · 远山科技', unread: 0, minutes: 45,
      messages: [
        ['赵启明', '昨天收到的演示版本我们试用了，导出报表的速度比之前快了很多。', 'in'],
        ['我', '感谢反馈，还有哪些地方需要调整？', 'out'],
        ['赵启明', '财务同事希望增加按部门筛选的功能，不着急，可以放到下个迭代。', 'in'],
      ],
    },
    {
      account: 2, title: '设计协作', group: true, unread: 0, minutes: 90,
      messages: [
        ['苏禾', '首页改版的交互稿更新了，移动端导航改成了底部标签栏。', 'in'],
        ['我', '收到，我看完后给你反馈。', 'out'],
      ],
    },
    {
      account: 0, title: '王凯', unread: 0, minutes: 150,
      messages: [
        ['王凯', '合同扫描件已经发到你的邮箱了，有空查收一下。', 'in'],
        ['我', '收到，谢谢！', 'out'],
      ],
    },
  ]
  chats.forEach((chat, i) => {
    const accountId = d.accounts[chat.account].id
    const id = `demo-chat-${i + 1}`
    const end = now - chat.minutes * 60_000
    d.conversations.push({
      id, accountId, key: `import:${chat.title}`, title: chat.title, peer: chat.title,
      isGroup: !!chat.group, transport: 'live', unread: chat.unread, archived: false, updatedAt: end,
    })
    chat.messages.forEach(([sender, content, direction], j) => {
      d.messages.push({
        id: uid(), accountId, conversationId: id, sender, content, direction,
        timestamp: end - (chat.messages.length - 1 - j) * 120_000,
      })
    })
  })
  const date = (offset: number) => {
    const t = new Date(now + offset * 86400_000)
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
  }
  d.tasks = [
    { id: uid(), title: '确认新版本发布说明', notes: '今天下午 4 点前向周宁反馈。', priority: 'high', due: date(0), done: false, accountId: d.accounts[2].id, conversationId: 'demo-chat-1', createdAt: now },
    { id: uid(), title: '给林悦发送报价和排期', notes: '第一阶段计划在下周三前交付。', priority: 'high', due: date(0), done: false, accountId: d.accounts[0].id, conversationId: 'demo-chat-2', createdAt: now - 1 },
    { id: uid(), title: '准备季度复盘材料', notes: '整理项目进展，控制在三页以内。', priority: 'normal', due: date(2), done: false, accountId: d.accounts[3].id, conversationId: 'demo-chat-3', createdAt: now - 2 },
    { id: uid(), title: '查收王凯发来的合同', notes: '', priority: 'low', due: date(0), done: true, accountId: d.accounts[0].id, conversationId: 'demo-chat-6', createdAt: now - 3 },
  ]
  d.drafts = [{
    id: uid(), conversationId: 'demo-chat-1',
    content: '收到，我会在今天下午 4 点前确认发布说明。发布时间和回滚方案我们再同步一次。',
    source: 'AI 助手', status: 'pending', createdAt: now - 60_000,
  }]
  d.notes = [{
    id: uid(), title: '本周工作重点',
    content: '1. 完成新版本发布。\n2. 跟进林悦的合作报价。\n3. 收集远山科技的报表需求。',
    updatedAt: now,
  }]
  return d
}
