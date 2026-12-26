// Sets up the Claude connector, asking as it goes: `node worker/claude/setup.mjs`. Safe to run again: it changes the keys and
// passphrase, and Claude then has to be connected again. Secrets go straight to Cloudflare and are not printed or committed,
// apart from the passphrase it makes for you, which is shown once.
import { spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const config = join('worker', 'claude', 'wrangler.toml')
const DEXIE_URL = /DEXIE_URL = "(.+)"/.exec(readFileSync(join(here, 'wrangler.toml'), 'utf8'))[1]
const KEY_FILE = 'claude-connector.key'
const EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$/

const run = (command, options = {}) => {
  const r = spawnSync(command, { cwd: root, shell: true, stdio: 'inherit', ...options })
  if (r.status !== 0) {
    console.error('\nThat step did not finish. Nothing is broken: fix what it says above and run this again.')
    process.exit(1)
  }
  return r
}
async function ask(question, ok = () => true) {
  // opened for each question, so it does not hold on to the keyboard while another program asks something
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (;;) {
      const answer = (await rl.question(question)).trim()
      if (ok(answer)) return answer
      console.log('That does not look right. Try again.')
    }
  } finally {
    rl.close()
  }
}
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
const suggest = () => Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')

console.log('1 of 4. Your sync account')
const email = await ask('The email you sign in to sync with in the planner: ', (x) => EMAIL.test(x))
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const place = (await ask(`Your time zone (Enter for ${zone}): `, (x) => {
  try {
    return !x || !!new Intl.DateTimeFormat('en', { timeZone: x })
  } catch {
    return false
  }
})) || zone

console.log('\n2 of 4. A key for the connector. If it asks for your email, a code is sent to you.')
if (!existsSync(join(root, 'dexie-cloud.key'))) run(`npx --yes dexie-cloud@3 connect ${DEXIE_URL}`)
if (!existsSync(join(root, KEY_FILE))) run(`npx --yes dexie-cloud@3 authorize ${email} --service-account --scopes ACCESS_DB,IMPERSONATE --out ${KEY_FILE}`)
const key = JSON.parse(readFileSync(join(root, KEY_FILE), 'utf8'))[DEXIE_URL]
if (!key?.clientId || !key.clientSecret) {
  console.error(`${KEY_FILE} is not for ${DEXIE_URL}. Delete it and run this again.`)
  process.exit(1)
}

console.log('\n3 of 4. The passphrase you will type once in Claude')
const made = suggest()
const passphrase = (await ask(`Press Enter to use  ${made}  or type your own (12 characters or more): `, (x) => !x || x.length >= 12)) || made

console.log('\n4 of 4. Putting it online')
const wrangler = `npx --prefix worker wrangler`
run(`${wrangler} deploy --config ${config}`)
const secrets = { DEXIE_CLIENT_ID: key.clientId, DEXIE_CLIENT_SECRET: key.clientSecret, PLANNER_USER: email, TIME_ZONE: place, OWNER_PASSPHRASE: passphrase, SIGNING_KEY: randomBytes(32).toString('hex') }
run(`${wrangler} secret bulk --config ${config}`, { input: JSON.stringify(secrets), stdio: ['pipe', 'inherit', 'inherit'] })
unlinkSync(join(root, KEY_FILE)) // it is in Cloudflare now, and a new one can always be made

console.log(`\nDone. Keep this passphrase: ${passphrase}
In Claude: Settings, Connectors, Add custom connector. Use the workers.dev address shown above with /mcp on the end.`)
