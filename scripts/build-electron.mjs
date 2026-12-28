import { build } from 'esbuild'

await build({
  entryPoints: ['electron/main.ts'],
  outfile: 'dist-electron/main.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron', 'bufferutil', 'utf-8-validate'],
  sourcemap: true,
})
await build({
  entryPoints: ['electron/preload.ts'],
  outfile: 'dist-electron/preload.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
})
await build({
  entryPoints: ['scripts/mcp-stdio.ts'],
  outfile: 'dist-electron/mcp-stdio.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['bufferutil', 'utf-8-validate'],
})
