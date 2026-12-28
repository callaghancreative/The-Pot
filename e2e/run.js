// Test rounds: builds an app in demo mode and plays full rounds through it.
//
//   node e2e/run.js web                          this checkout's web app
//   node e2e/run.js phone --dir <checkout>       the iPhone app's code, in a browser
//   options: --seed <text> (repeat a run)  --out <folder>  --no-build
//
// Demo mode is an in-memory database, and every request that leaves this
// machine is blocked and reported, so real players' rounds are never touched.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { SCENARIOS, playEvent, playRound, seededRandom } from './play.js'

const { chromium } = createRequire(import.meta.url)('playwright')
const args = process.argv.slice(2)
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const app = args[0]
if (!['web', 'phone'].includes(app)) {
  console.error('Usage: node e2e/run.js web|phone [--dir checkout] [--seed text] [--out folder] [--no-build]')
  process.exit(2)
}
const root = path.resolve(option('--dir', '.'))
const seed = option('--seed', new Date().toISOString().slice(0, 10))
const out = path.resolve(option('--out', 'e2e-results'), app)
const site = path.join(out, 'site')
fs.mkdirSync(out, { recursive: true })

if (!args.includes('--no-build')) {
  const [cwd, command, extra] = app === 'web'
    ? [root, ['vite', 'build', '--outDir', site, '--emptyOutDir'], { VITE_DEMO: '1' }]
    : [path.join(root, 'mobile'), ['expo', 'export', '-p', 'web', '--output-dir', site], { EXPO_PUBLIC_DEMO: '1', EXPO_OFFLINE: '1' }]
  execFileSync('npx', ['--no-install', ...command], { cwd, env: { ...process.env, ...extra }, stdio: ['ignore', 'ignore', 'inherit'] })
}

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }
const server = createServer((request, response) => {
  const wanted = path.join(site, decodeURIComponent(new URL(request.url, 'http://x').pathname))
  const file = wanted.startsWith(site) && fs.existsSync(wanted) && fs.statSync(wanted).isFile() ? wanted : path.join(site, 'index.html')
  response.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream')
  fs.createReadStream(file).pipe(response)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()

const results = await Promise.all(SCENARIOS.map(async (scenario, index) => {
  const problems = []
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' })
  await context.route(url => url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:', route => {
    problems.push(`Tried to contact ${new URL(route.request().url()).host}`)
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  // Keeping the screen awake works differently in a browser; this one message
  // can't happen on a real phone.
  const browserOnly = error => app === 'phone' && /wake lock .* has not activated yet/i.test(error.message)
  page.on('pageerror', error => !browserOnly(error) && problems.push(`Crash: ${error.message}`))
  page.on('console', message => message.type() === 'error' && problems.push(`Error logged: ${message.text()}`))
  try {
    await page.goto(origin)
    await (scenario.event ? playEvent : playRound)({ page, app, scenario, random: seededRandom(`${seed}/${index}`), problems })
  } catch (error) {
    problems.push(`Stopped: ${error.message.split('\n').slice(0, 4).join(' ')}`)
  }
  if (problems.length) await page.screenshot({ path: path.join(out, `round-${index + 1}.png`), fullPage: true }).catch(() => {})
  await context.close()
  return { round: scenario.name, problems: [...new Set(problems)] }
}))

await browser.close()
server.close()
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ app, seed, results }, null, 2))
for (const { round, problems } of results) {
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${app}: ${round}`)
  problems.forEach(problem => console.log(`     - ${problem}`))
}
console.log(`Seed: ${seed}`)
process.exit(results.some(result => result.problems.length) ? 1 : 0)
