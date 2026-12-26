// Sign-in for the Claude connector (MCP). Claude's app finds this through the .well-known documents, registers itself, then
// sends you to /oauth/authorize, where you type your passphrase once. It then gets a token that lasts 30 days.
// Nothing is stored in the database: codes and tokens are signed with SIGNING_KEY, so they check themselves.

export interface OAuthEnv {
  /** Set with `wrangler secret put OWNER_PASSPHRASE`. The one thing that lets Claude in. */
  OWNER_PASSPHRASE?: string
  /** Set with `wrangler secret put SIGNING_KEY`. Any long random text. */
  SIGNING_KEY?: string
  /** Cloudflare's rate limiter (wrangler.toml). It is what stops someone trying passphrases over and over. */
  SIGN_IN_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> }
}

/** The page is on the open internet, so short secrets are refused. */
const MIN_PASSPHRASE = 12
const MIN_SIGNING_KEY = 32
export const signInReady = (env: OAuthEnv) => (env.OWNER_PASSPHRASE?.length ?? 0) >= MIN_PASSPHRASE && (env.SIGNING_KEY?.length ?? 0) >= MIN_SIGNING_KEY

const CODE_SECONDS = 5 * 60
const TOKEN_SECONDS = 30 * 24 * 60 * 60
const enc = new TextEncoder()

const b64url = (bytes: Uint8Array): string => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const unb64url = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Signs a small payload as `payload.signature`. */
export async function signPayload(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)))
  return `${body}.${b64url(sig)}`
}

/** Returns the payload if the signature is right and it has not expired; otherwise null. */
export async function readPayload(secret: string, token: string): Promise<Record<string, unknown> | null> {
  try {
    const [body, sig] = token.split('.')
    if (!body || !sig) return null
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64url(sig), enc.encode(body)))) return null
    const payload = JSON.parse(new TextDecoder().decode(unb64url(body))) as Record<string, unknown>
    return typeof payload.exp === 'number' && payload.exp >= Math.floor(Date.now() / 1000) ? payload : null
  } catch {
    return null // not something we made
  }
}

/** True when a bearer token from Claude is a valid, unexpired access token. */
export async function isSignedIn(request: Request, secret: string | undefined): Promise<boolean> {
  if (!secret) return false
  const match = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')
  if (!match) return false
  const payload = await readPayload(secret, match[1])
  return payload?.typ === 'access'
}

/** Compares two strings in the same time whatever they contain. */
function same(a: string, b: string): boolean {
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  const len = Math.max(x.length, y.length)
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** Where the Worker lives, as Claude sees it. */
const origin = (request: Request) => new URL(request.url).origin

/**
 * Where a sign-in may be sent back to: Claude itself, or this computer (Claude's local tools). Anywhere else could be
 * someone using a look-alike link to collect your sign-in.
 */
function allowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri)
    if (u.protocol === 'https:') return ['claude.ai', 'claude.com'].includes(u.hostname)
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

export function protectedResourceMetadata(request: Request): Response {
  const o = origin(request)
  return json({ resource: `${o}/mcp`, authorization_servers: [o], bearer_methods_supported: ['header'] })
}

export function authorizationServerMetadata(request: Request): Response {
  const o = origin(request)
  return json({
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
  })
}

/** Dynamic client registration. Nothing is kept: sign-in still needs your passphrase and a matching PKCE code. */
export async function registerClient(request: Request): Promise<Response> {
  let body: { redirect_uris?: unknown; client_name?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return json({ error: 'invalid_client_metadata', error_description: 'Send the client details as JSON' }, 400)
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === 'string') : []
  if (uris.length === 0 || !uris.every(allowedRedirect)) {
    return json({ error: 'invalid_redirect_uri', error_description: 'Only Claude can connect here' }, 400)
  }
  return json(
    {
      client_id: crypto.randomUUID(),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: typeof body.client_name === 'string' ? body.client_name : 'Claude',
      redirect_uris: uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    },
    201,
  )
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function signInPage(fields: Record<string, string>, error?: string): Response {
  const hidden = Object.entries(fields)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
    .join('')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect Claude to your day planner</title>
<style>body{font-family:system-ui,sans-serif;background:#f4ede3;color:#2a2418;margin:0;padding:24px;display:grid;place-items:center;min-height:100vh}
main{max-width:360px;width:100%}h1{font-size:1.3rem}input[type=password]{width:100%;box-sizing:border-box;font-size:1rem;padding:10px;border:1px solid #bfb49c;border-radius:8px}
button{margin-top:12px;width:100%;font-size:1rem;padding:10px;border:0;border-radius:8px;background:#2a6f37;color:#fff}.err{color:#b53829}</style></head>
<body><main><h1>Let Claude use your day planner?</h1><p>Type your passphrase to connect Claude. You only need to do this again after 30 days.</p>
${error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/oauth/authorize">${hidden}<label>Passphrase<input type="password" name="passphrase" autocomplete="current-password" autofocus required></label><button type="submit">Connect</button></form>
</main></body></html>`
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}

/** Checks the authorize request's details, returning the first problem, or null when all is well. */
function badRequest(p: URLSearchParams): string | null {
  if (p.get('response_type') !== 'code') return 'This connection must ask for a code.'
  if (!p.get('client_id')) return 'The connection did not say who it is.'
  if (!allowedRedirect(p.get('redirect_uri') ?? '')) return 'The connection gave a return address that is not allowed.'
  if (!p.get('code_challenge') || p.get('code_challenge_method') !== 'S256') return 'The connection must use PKCE with S256.'
  return null
}

export async function authorize(request: Request, env: OAuthEnv): Promise<Response> {
  if (!signInReady(env)) {
    return new Response(`Sign-in is not set up yet. The Worker needs the secrets OWNER_PASSPHRASE (${MIN_PASSPHRASE} characters or more) and SIGNING_KEY (${MIN_SIGNING_KEY} or more).`, { status: 503 })
  }
  const keys = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']

  if (request.method === 'GET') {
    const p = new URL(request.url).searchParams
    const problem = badRequest(p)
    if (problem) return new Response(problem, { status: 400 })
    const fields = Object.fromEntries(keys.filter((k) => p.get(k) != null).map((k) => [k, p.get(k)!]))
    return signInPage(fields)
  }

  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const form = await request.formData()
  const fields = Object.fromEntries(keys.filter((k) => form.get(k) != null).map((k) => [k, String(form.get(k))]))
  const problem = badRequest(new URLSearchParams(fields))
  if (problem) return new Response(problem, { status: 400 })

  if (env.SIGN_IN_LIMIT && !(await env.SIGN_IN_LIMIT.limit({ key: 'sign-in' })).success) return signInPage(fields, 'Too many tries. Wait a minute, then try again.')
  const typed = String(form.get('passphrase') ?? '')
  if (!same(typed, env.OWNER_PASSPHRASE!)) {
    // a short pause on every wrong guess makes guessing the passphrase slow
    await new Promise((r) => setTimeout(r, 1000))
    return signInPage(fields, 'That passphrase is not right.')
  }

  const code = await signPayload(env.SIGNING_KEY!, {
    typ: 'code',
    client_id: fields.client_id,
    redirect_uri: fields.redirect_uri,
    challenge: fields.code_challenge,
    exp: Math.floor(Date.now() / 1000) + CODE_SECONDS,
  })
  const back = new URL(fields.redirect_uri)
  back.searchParams.set('code', code)
  if (fields.state) back.searchParams.set('state', fields.state)
  return new Response(null, { status: 302, headers: { Location: back.toString() } })
}

export async function token(request: Request, env: OAuthEnv): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'invalid_request' }, 405)
  if (!signInReady(env)) return json({ error: 'server_error', error_description: 'Sign-in is not set up' }, 500)
  const form = await request.formData()
  const fail = (error: string, description: string) => json({ error, error_description: description }, 400)
  if (form.get('grant_type') !== 'authorization_code') return fail('unsupported_grant_type', 'Use the authorization code')

  const payload = await readPayload(env.SIGNING_KEY!, String(form.get('code') ?? ''))
  if (!payload || payload.typ !== 'code') return fail('invalid_grant', 'That code is not valid or has expired. Connect again.')
  if (payload.client_id !== form.get('client_id') || payload.redirect_uri !== form.get('redirect_uri')) {
    return fail('invalid_grant', 'The code was issued to a different connection')
  }
  // PKCE: the verifier must hash to the challenge sent when the code was made
  const verifier = String(form.get('code_verifier') ?? '')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier)))
  if (!same(b64url(digest), String(payload.challenge))) return fail('invalid_grant', 'The PKCE check failed')

  const access = await signPayload(env.SIGNING_KEY!, { typ: 'access', exp: Math.floor(Date.now() / 1000) + TOKEN_SECONDS })
  return json({ access_token: access, token_type: 'Bearer', expires_in: TOKEN_SECONDS })
}
