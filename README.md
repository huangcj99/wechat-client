# 消息工作台

一款 macOS 桌面应用，用于在本地汇总多个微信和企业微信账号的消息，并连接 AI Agent 处理回复、待办和工作笔记。

## 功能

- 添加多个微信和企业微信账号，在统一收件箱中搜索、筛选和归档会话。
- 采用微信和企业微信桌面客户端的三栏布局。点击左侧头像可切换账号；微信会话使用绿色消息气泡，企业微信会话使用蓝色消息气泡。
- 右键点击会话可置顶、设置消息免打扰或归档。右键点击消息可复制、引用或收藏。
- 在「通讯录」中查看联系人和群聊，在「收藏」中查看收藏的消息。按 Enter 发送消息，按 Shift + Enter 换行。
- 使用微信 ClawBot、企业微信智能机器人或企业微信自建应用收发消息。
- 导入普通聊天记录，自动读取指定文件夹，或通过带令牌的接口接入自定义消息桥接。
- 使用兼容 OpenAI 的模型、本地 Ollama 或自定义 HTTP Agent 总结消息、起草回复、提取待办和撰写工作文档。
- 通过 MCP 或 HTTP 接口让外部 Agent 访问已授权的账号。
- AI 生成的回复先进入待确认列表，由用户检查后发送。
- 独立的演示工作区，无需连接账号即可体验。

## 与官方客户端同时使用

本应用通过微信 ClawBot、企业微信智能机器人或企业微信自建应用收发消息，不使用官方桌面客户端的登录会话。阅读、归档和删除消息只改变本应用中的记录。本应用不会写入官方微信或企业微信的数据目录，并拒绝将这些目录设为存储目录或导入目录。

这些接口只覆盖发送给相应机器人或应用的消息。通过机器人发送的回复不会写入官方客户端中的普通好友聊天记录。

## 本地存储与定时任务

Mac 应用的数据位于 `~/Library/Application Support/wechat-workbench/`，浏览器开发模式默认位于项目的 `.data/`。演示数据单独保存在其 `demo/` 子目录中。在「设置」中可以查看和复制每个账号的目录。

```text
xwechat_files/<微信账号>/
  db_storage/message/message_0.db     Msg_<md5(会话标识)>、Name2Id
  db_storage/contact/contact.db       contact、chat_room、chatroom_member
  db_storage/session/session.db       SessionTable
  db_storage/favorite/favorite.db
  db_storage/hardlink/hardlink.db
  msg/attach/<会话>/<年月>/Img/
  msg/file/<年月>/
  msg/video/<年月>/
  agent/

WeWorkMac/Profiles/<企业微信账号>/
  message.db                          message_table
  session.db                          conversation_table、conversation_user_table
  user.db                             user_table
  Caches/<类型>/<年月>/<文件哈希>/
  agent/
```

每个账号的完整数据和登录凭据使用独立派生的密钥加密，保存在该账号的 `.private/` 中。开启「允许 AI 访问」后，该账号还会生成可供本地 Agent 读取的标准 SQLite 数据库、附件和 JSON 文件。关闭此权限会删除这些可读副本。收到的附件会自动下载，单个附件最大 50 MB。

企业微信不同版本的目录有所差异。本应用采用企业微信 5.x 的 `message.db`、`session.db` 和 `user.db` 结构；部分较早的 Mac 版本使用 `Messages1/Info.db`。本应用的数据库目录和主要字段参照官方客户端，但文件位于独立目录，不能直接替换官方客户端的数据。

为 Codex 或 WorkBuddy 创建定时任务时，将工作目录设为某个账号的目录，并让任务先阅读其中的 `AGENTS.md`。任务读取 `agent/inbox/` 中的新消息：

- 处理完成后，将文件移动到 `agent/processed/`。
- 需要写回待办、笔记或回复草稿时，按 `AGENTS.md` 的格式写入 `agent/results/<messageId>.json`。回复草稿仍需用户确认才会发送。

在设置中还可以为每个账号生成专用的 MCP 和 HTTP 令牌，使外部 Agent 只能访问该账号。

## 接入范围

官方机器人和应用接口只能读取用户发送给相应机器人或应用的消息，无法同步账号中的全部好友聊天和群聊。

| 接入方式 | 可接收的内容 | 回复方式 |
| --- | --- | --- |
| 微信 ClawBot | 用户发送给微信 ClawBot 的消息，以及转发给它的内容 | 由 ClawBot 回复 |
| 企业微信智能机器人 | 发送给机器人的单聊消息，以及群聊中 @机器人的消息 | 由机器人回复 |
| 企业微信自建应用 | 企业成员发送给该应用的消息 | 由应用回复 |
| 导入与自定义桥接 | 用户主动导入的普通聊天记录 | 复制回复后在原客户端发送 |

通过上述接口收到的图片、文件等附件会自动保存到对应账号的目录。导入的聊天记录如果只包含附件提示，需要在原客户端查看原文件。

## 本地运行

需要 Node.js 22.12 或更高版本。

```bash
npm install
npm run desktop
```

浏览器开发模式：

```bash
WORKBENCH_DEMO=1 npm run dev
```

打开 `http://127.0.0.1:4783`。去掉 `WORKBENCH_DEMO=1` 则从真实工作区启动。浏览器开发模式使用项目中的 `.data` 目录，与 Mac 应用的数据分开。

## 打包 Mac 应用

在 Mac 上运行：

```bash
npm run dist:mac
```

安装包生成在 `release/`，包含 Apple 芯片和 Intel 芯片的 DMG 与 ZIP。也可以在 GitHub 仓库的 Actions 中手动运行 **Build macOS app**。

未配置 Apple 签名时，生成的是未签名安装包。正式分发需要配置自己的 Apple Developer 签名和公证。

## 连接账号

### 微信 ClawBot

在「账号管理」中添加账号，选择「微信 ClawBot 扫码」，然后用手机微信扫码。手机微信需要支持 ClawBot 插件，通常位于「我 → 设置 → 插件」。每个微信账号分别添加一次。

### 企业微信智能机器人

在企业微信中创建智能机器人，开启 API 模式，选择长连接，将 Bot ID 和 Secret 填入应用。此方式不需要公网服务器。同一个机器人同时只能保持一个连接。

### 企业微信自建应用

填写企业 ID、Agent ID、应用 Secret，以及回调 Token 和 EncodingAESKey。应用的回调服务默认监听 `127.0.0.1:4786`。将账号设置中显示的 `/wecom/<账号ID>` 路径通过 HTTPS 反向代理或隧道提供给企业微信。

回调服务与界面服务、外部 Agent 服务相互独立。配置公网转发时，只转发回调服务所需的路径。企业微信发送应用消息可能还要求配置企业可信 IP。

### 导入普通聊天记录

点击「导入聊天记录」，粘贴文本或选择 UTF-8 编码的 TXT、JSON 文件。

文本示例：

```text
林悦 2026-12-27 10:20
请把报价单发给我。

我 2026-12-27 10:22
好的，下午发给你。
```

JSON 示例：

```json
[
  {
    "id": "message-001",
    "conversation": "项目组",
    "sender": "林悦",
    "content": "明天下午三点开会。",
    "timestamp": "2026-12-27T10:20:00+08:00",
    "direction": "in",
    "isGroup": true
  }
]
```

在账号设置中可以指定自动导入文件夹。应用每 5 秒检查该文件夹中的 TXT 和 JSON 文件。为不同账号使用不同的文件夹。

### 自定义消息桥接

向 `POST http://127.0.0.1:4786/ingest/<账号ID>` 发送上述单条消息，或发送 `{ "messages": [...] }`。请求需要携带：

```http
Authorization: Bearer <账号设置中的桥接令牌>
Content-Type: application/json
```

## 连接 AI

在「设置」中选择：

- **AI 模型接口**：填写兼容 OpenAI Chat Completions 的地址、模型名称和 API Key。本地 Ollama 可使用 `http://127.0.0.1:11434/v1`。
- **自定义 Agent**：填写自己的 HTTP 服务地址。应用会 POST JSON，包含 `action`、`prompt`、`context`、`history`、`instructions` 和可选的 `attachment`。

自定义 Agent 返回：

```json
{
  "answer": "今天需要确认报价。",
  "tasks": [
    { "title": "发送报价单", "priority": "high", "due": "2026-12-27" }
  ],
  "drafts": [
    { "conversationId": "请求上下文中的会话 ID", "content": "报价单稍后发您。" }
  ],
  "notes": [
    { "title": "工作记录", "content": "已与客户确认需求。" }
  ]
}
```

每个账号都可以单独关闭 AI 访问。开启自动处理后，新收到的实时消息会自动生成摘要、待办和回复草稿。

## 连接外部 Agent

在真实工作区的「设置」中启用外部 Agent 接口。

MCP Streamable HTTP 地址：

```text
http://127.0.0.1:4785/mcp
```

配置示例：

```json
{
  "mcpServers": {
    "wechat-workbench": {
      "url": "http://127.0.0.1:4785/mcp",
      "headers": {
        "Authorization": "Bearer <访问令牌>"
      }
    }
  }
}
```

只支持 stdio 的 MCP 客户端可以在构建项目后使用以下配置，将路径替换为项目的实际路径：

```json
{
  "mcpServers": {
    "wechat-workbench": {
      "command": "node",
      "args": ["/absolute/path/to/wechat-workbench/dist-electron/mcp-stdio.cjs"],
      "env": {
        "WORKBENCH_AGENT_TOKEN": "<访问令牌>"
      }
    }
  }
}
```

HTTP 接口：

```bash
curl http://127.0.0.1:4785/v1/tools \
  -H "Authorization: Bearer $WORKBENCH_AGENT_TOKEN"

curl http://127.0.0.1:4785/v1/tools/search_messages \
  -H "Authorization: Bearer $WORKBENCH_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"query":"报价"}'
```

外部 Agent 可以读取已授权的消息、创建和更新待办、创建笔记及回复草稿，不能直接发送消息。

## 数据与快捷键

- Mac 应用的数据保存在 `~/Library/Application Support/wechat-workbench/`。
- 工作数据使用 AES-256-GCM 加密，加密密钥由 macOS 钥匙串保护。
- 浏览器开发模式使用仅当前系统用户可读写的本地密钥文件。
- 演示数据单独保存在 `demo/` 子目录中。
- 关闭 Mac 窗口后，应用继续在菜单栏运行。按 `⌘ Q` 或从菜单栏退出。
- 按 `⌘ Shift M` 显示应用窗口。

## 开发检查

```bash
npm test
npm run lint
npm run build
```
