// Source archive installs use the host's compiler. Build in isolation and
// publish only a complete tree when several CLI processes start together.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const dist = join(cwd, 'dist')
const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
const outputs = [
  ...Object.values(manifest.exports).flatMap((value) =>
    typeof value === 'string' ? [value] : Object.values(value),
  ),
  ...Object.values(manifest.bin),
  'dist/harness.js',
].filter((path) => path.startsWith('./dist/') || path.startsWith('dist/'))
const ready = () => outputs.every((path) => existsSync(join(cwd, path)))

export function ensureBuilt(force = false) {
  if (!force && ready()) return
  if (!force && existsSync(dist)) rmSync(dist, { recursive: true })
  const compiler = fileURLToPath(import.meta.resolve('typescript/bin/tsc'))
  const temp = mkdtempSync(join(cwd, '.dist-'))
  try {
    execFileSync(process.execPath, [compiler, '-p', cwd, '--outDir', temp], {
      cwd,
      stdio: ['ignore', 2, 2],
    })
    // Emitted declarations must resolve in consumers that only install dist.
    for (const path of globSync('**/*.d.ts', { cwd: temp })) {
      const declaration = join(temp, path)
      writeFileSync(
        declaration,
        readFileSync(declaration, 'utf8').replace(
          /(from |import\()(['"]\.{1,2}\/[^'"]+)\.tsx?(['"])/g,
          '$1$2.js$3',
        ),
      )
    }
    const src = join(cwd, 'src')
    for (const path of globSync(['**/*.css', '**/*.mjs', '**/*.d.mts', '**/*.svg'], { cwd: src })) {
      mkdirSync(dirname(join(temp, path)), { recursive: true })
      copyFileSync(join(src, path), join(temp, path))
    }
    const engine = join(temp, 'browser-engine.js')
    writeFileSync(
      engine,
      readFileSync(engine, 'utf8').replace('pattern.worker.ts?', 'pattern.worker.js?'),
    )
    execFileSync(process.execPath, ['tools/harness.mjs', temp], { cwd, stdio: ['ignore', 2, 2] })
    chmodSync(join(temp, 'runner/cli.js'), 0o755)
    chmodSync(temp, 0o755)
    if (force) rmSync(dist, { force: true, recursive: true })
    try {
      renameSync(temp, dist)
    } catch (err) {
      if (!ready()) throw err
    }
  } finally {
    rmSync(temp, { force: true, recursive: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  ensureBuilt(!process.argv.includes('--if-needed'))
