import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const token = process.env.WORKBENCH_AGENT_TOKEN
const port = Number(process.env.WORKBENCH_AGENT_PORT || 4785)

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  if (!token) throw new Error('请设置 WORKBENCH_AGENT_TOKEN。')
  const client = new Client({ name: 'wechat-workbench-stdio', version: '0.1.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return await fn(client)
  } finally {
    await client.close()
  }
}

const server = new Server(
  { name: 'wechat-workbench', version: '0.1.0' },
  { capabilities: { tools: {} } },
)
server.setRequestHandler(ListToolsRequestSchema, async () => await withClient(client => client.listTools()))
server.setRequestHandler(CallToolRequestSchema, async request => {
  try {
    const result = await withClient(client => client.callTool(request.params))
    return result as { content: { type: 'text'; text: string }[] }
  } catch (e) {
    return {
      isError: true,
      content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
    }
  }
})
void server.connect(new StdioServerTransport())
