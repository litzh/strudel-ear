import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'strudel-ear-install-')))
const game = fileURLToPath(new URL('../', import.meta.url))
const cwd = join(root, 'consumer')
const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' }
function npm(dir, args) {
  return execFileSync(
    'npm',
    [
      ...args,
      '--cache',
      join(root, 'cache'),
      '--ignore-scripts',
      '--offline',
      '--no-audit',
      '--no-fund',
    ],
    { cwd: dir, encoding: 'utf8', env, timeout: 90000 },
  )
}
const archives = new Map()
function pack(dir) {
  const file = join(dir, 'package.json')
  const { name, dependencies } = JSON.parse(readFileSync(file, 'utf8'))
  if (archives.has(name)) return
  const result = JSON.parse(npm(dir, ['pack', '--pack-destination', root, '--json']))
  const pkg = Array.isArray(result) ? result[0] : result[name]
  assert.equal(pkg.name, name)
  archives.set(name, join(root, pkg.filename))
  for (const dep of Object.keys(dependencies ?? {})) {
    let folder = dirname(createRequire(file).resolve(dep))
    while (
      !existsSync(join(folder, 'package.json')) ||
      JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).name !== dep
    ) {
      assert.notEqual(folder, dirname(folder), dep)
      folder = dirname(folder)
    }
    pack(folder)
  }
}
try {
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  pack(game)
  npm(cwd, ['install', '--no-save', ...archives.values()])
  const copy = join(cwd, 'node_modules', 'strudel-ear')
  assert.equal(realpathSync(copy), copy)
  assert.ok(!existsSync(join(copy, 'src')))
  assert.ok(!existsSync(join(cwd, 'node_modules', 'react')))
  for (const item of Object.values(
    JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8')).exports,
  )) {
    for (const path of typeof item === 'string' ? [item] : Object.values(item))
      assert.ok(existsSync(join(copy, path)), path)
  }
  writeFileSync(
    join(cwd, 'consumer.mts'),
    `
    import { demoTrack, checkDraft, type EarReplay } from 'strudel-ear'
    import { parseChallenge } from 'strudel-ear/author'
    import { type Agent, play } from 'strudel-ear/runner'
    checkDraft(demoTrack, demoTrack.referenceCode)
    const agent:Agent = async ({check}) => {await check('s("bd")'); return 's("bd")'}
    const record:EarReplay=await play({track:parseChallenge(''),agent})
    console.log(record.final.code)
  `,
  )
  execFileSync(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
      '--noEmit',
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'ES2023',
      '--typeRoots',
      dirname(dirname(fileURLToPath(import.meta.resolve('@types/node/package.json')))),
      '--types',
      'node',
      'consumer.mts',
    ],
    { cwd, env, stdio: 'inherit' },
  )
  writeFileSync(
    join(cwd, 'check.mjs'),
    `
    import assert from 'node:assert/strict'
    import { readFileSync } from 'node:fs'
    import { demoTrack, checkDraft, STRUDEL_PROTOCOL, parseReplay } from 'strudel-ear'
    import { checkPattern } from 'strudel-ear/check'
    import { play } from 'strudel-ear/runner'
    import { ensureBuilt } from 'strudel-ear/build'
    ensureBuilt()
    assert.equal(typeof play,'function')
    assert.equal(STRUDEL_PROTOCOL,'strudel-ear-2')
    checkDraft(demoTrack,demoTrack.referenceCode)
    assert.ok((await checkPattern({code:demoTrack.referenceCode,durationSec:8,cps:0.5})).events > 20)
    if(process.env.STRUDEL_EAR_TEST_BROWSER)assert.ok(parseReplay(readFileSync('replay.json','utf8')).final.score)
  `,
  )
  const run = (...args) =>
    execFileSync(process.execPath, ['--no-experimental-strip-types', ...args], {
      cwd,
      env,
      stdio: 'inherit',
      timeout: 60000,
    })
  run(
    join(copy, 'dist/runner/cli.js'),
    ...(env.STRUDEL_EAR_TEST_BROWSER ? ['play', '--out', 'replay.json'] : ['--help']),
  )
  run('check.mjs')
  console.log('离线安装验证通过，已独立加载游戏包与全部运行时依赖')
} finally {
  rmSync(root, { recursive: true, force: true })
}
