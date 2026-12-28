import path from 'node:path'
import { AppServer } from './http.ts'
import { Store } from './store.ts'
import { Workspace } from './workspace.ts'

const dir = path.resolve(process.env.WORKBENCH_DATA_DIR || '.data')
const server = new AppServer(new Workspace(new Store(dir)), {
  uiPort: Number(process.env.WORKBENCH_UI_PORT || 4784),
  agentPort: Number(process.env.WORKBENCH_AGENT_PORT || 4785),
  callbackPort: Number(process.env.WORKBENCH_CALLBACK_PORT || 4786),
  staticDir: path.resolve('dist'),
  devSession: true,
  initialDemo: process.env.WORKBENCH_DEMO === '1',
})
await server.start()
console.log(`消息工作台后端：http://127.0.0.1:${server.uiPort}`)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close()
    process.exit(0)
  })
}
