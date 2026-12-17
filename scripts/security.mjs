// Security check for the daily site audit: the parts of a security review
// that a script can do without the network or the live database. The audit's
// Security review step adds the live part (Supabase's security advisors, read
// only) and a read of the last day's changes.
//
//   node scripts/security.mjs [built site folder ...]
//
// Pass the folder of the built site (the audit passes dist) to look for
// secret keys in what ships to browsers. Prints one line per check and ends
// with "Security: N of M checks passed". Exit code 1 when a check finds
// something, 2 when a check could not run. Secret values are never printed,
// only where they are.
//
// This repository is public. Nothing here prints a secret, and nothing here
// reaches the live site or the database.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BINARY = /\.(webp|png|jpe?g|gif|ico|woff2?|ttf|otf|pdf|zip|mp4|webm)$/i;

// Keys that must never be in the repo or reach a browser. The Supabase
// publishable (anon) key is meant to ship; a JWT counts only when its role is
// a server role.
const SECRETS = [
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['database password in a connection string', /\bpostgres(?:ql)?:\/\/[^:\s'"/]+:[^@\s'"]+@/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI API key', /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['Stripe secret key', /\b[rs]k_live_[A-Za-z0-9]{20,}/],
  ['Stripe webhook signing secret', /\bwhsec_[A-Za-z0-9]{24,}/],
  ['Resend API key', /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
];
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;
const SERVER_ROLES = ['service_role', 'supabase_admin', 'postgres'];

// The one place raw HTML is built on purpose, and why it is safe. Anything
// else that turns text into HTML or code is a finding.
const RAW_HTML_ALLOWED = {
  // The Florida map's gradients and coastline: fixed colors and coordinates
  // from the code itself, nothing a person typed and nothing from the database.
  'src/components/FloridaNetwork.tsx': ['.innerHTML ='],
};

// Storage buckets that are public on purpose. 'media' holds the homepage
// photos and clips; only admins can upload, with a size and type limit
// (supabase/migrations/20260903_spotlight_video_media.sql).
const PUBLIC_BUCKETS = ['media'];

// Who may call each server function, and the check that must come before the
// function uses its service key, Stripe or email. A new function has to be
// added here with its check, or this script reports it.
const GUARDS = {
  // The scheduled sweeps: no database login, only the sweep key.
  'event-sweep': { guard: /sameKey\(req\.headers\.get\('x-sweep-key'\)/, before: /SUPABASE_SERVICE_ROLE_KEY/ },
  'hub-check': { guard: /sameKey\(req\.headers\.get\('x-sweep-key'\)/, before: /SUPABASE_SERVICE_ROLE_KEY/ },
  'job-sweep': { guard: /sameKey\(req\.headers\.get\('x-sweep-key'\)/, before: /SUPABASE_SERVICE_ROLE_KEY/ },
  'meeting-sweep': { guard: /sameKey\(req\.headers\.get\('x-sweep-key'\)/, before: /SUPABASE_SERVICE_ROLE_KEY/ },
  // Board admins only: the caller's own session must pass is_admin().
  'change-login-email': { guard: /\.rpc\('is_admin'\)/, before: /SUPABASE_SERVICE_ROLE_KEY/ },
  'import-members': { guard: /\.rpc\('is_admin'\)/, before: /SUPABASE_SERVICE_ROLE_KEY/ },
  // Stripe only: the signature is verified before anything is read or written.
  'stripe-webhook': { guard: /if \(!verdict\.ok\)/, before: /createClient\(/ },
  // The database webhook only: its shared secret.
  'notify-board': { guard: /req\.headers\.get\('x-webhook-secret'\) !== secret/, before: /RESEND_API_KEY/ },
  // The daily job only: a token signed by this project, anon or service role.
  'renewal-reminders': { guard: /role !== 'anon' && role !== 'service_role'/, before: /createClient\(/ },
  // A signed-in member: their own session, checked before Stripe is called.
  'create-checkout': { guard: /auth\.getUser\(\)/, before: /api\.stripe\.com/ },
  // Public by design (anyone with the public key). Each has its own
  // server-side limit, which must come before the action it limits.
  'apply-checkout': { guard: /online_dues !== true/, also: /app\.status !== 'new'/, before: /api\.stripe\.com/ },
  'password-link': { guard: /password_link_log/, before: /generateLink\(/ },
  // 'create' is public (capped in create_invoice()); every other action needs
  // an admin, checked by adminCaller() before the first of them.
  invoices: { guard: /await adminCaller\(supabase, req\)/, onlyPublicAction: 'create' },
};

const results = [];
let incomplete = false;
function check(name, run) {
  try {
    const found = run();
    results.push({ name, found });
    console.log(found.length ? `FOUND  ${name}` : `ok     ${name}`);
    for (const f of found) console.log(`         ${f}`);
  } catch (e) {
    incomplete = true;
    console.log(`COULD NOT RUN  ${name}: ${e.message}`);
  }
}

function filesIn(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

function secretsIn(paths) {
  const found = [];
  for (const path of paths) {
    if (BINARY.test(path) || !existsSync(path) || statSync(path).isDirectory()) continue;
    const text = readFileSync(path, 'utf8');
    if (text.includes('\0')) continue;
    const lineOf = (index) => text.slice(0, index).split('\n').length;
    for (const [kind, re] of SECRETS) {
      const m = re.exec(text);
      if (m) found.push(`${path}:${lineOf(m.index)}  ${kind}`);
    }
    for (const m of text.matchAll(JWT)) {
      let role = '';
      try {
        role = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role ?? '';
      } catch {
        continue;
      }
      if (SERVER_ROLES.includes(role)) found.push(`${path}:${lineOf(m.index)}  Supabase key with the ${role} role`);
    }
  }
  return found;
}

// Code with the comments taken out, so a comment that mentions innerHTML or a
// header name doesn't count.
function code(path) {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const siteCode = [...filesIn('src'), ...filesIn('supabase/functions')].filter((p) => /\.(tsx?|jsx?)$/.test(p));
const migrations = readdirSync('supabase/migrations')
  .filter((n) => n.endsWith('.sql'))
  .sort()
  .map((n) => ({ path: join('supabase/migrations', n), sql: readFileSync(join('supabase/migrations', n), 'utf8') }));

// Every function in the migrations, newest definition last, in the order the
// statements appear (a file may drop a function and make it again).
function databaseFunctions() {
  const latest = new Map();
  for (const { path, sql } of migrations) {
    const events = [];
    for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\bas\s+(\$\w*\$)/gi)) {
      const close = sql.indexOf(m[3], m.index + m[0].length);
      const body = close < 0 ? '' : sql.slice(m.index + m[0].length, close);
      const trailer = close < 0 ? '' : sql.slice(close + m[3].length, sql.indexOf(';', close));
      const attributes = m[0] + trailer;
      events.push({ at: m.index, name: m[1].toLowerCase(), fn: { path, body, attributes, definer: /security\s+definer/i.test(attributes) } });
    }
    for (const m of sql.matchAll(/drop function (?:if exists )?(?:public\.)?(\w+)/gi)) events.push({ at: m.index, name: m[1].toLowerCase(), fn: null });
    for (const e of events.sort((a, b) => a.at - b.at)) {
      if (e.fn) latest.set(e.name, e.fn);
      else latest.delete(e.name);
    }
  }
  return latest;
}

check('No secret keys in the repo', () => secretsIn(tracked));

const builds = process.argv.slice(2);
check('No secret keys in the built site', () => {
  if (!builds.length) throw new Error('no built site folder given');
  for (const dir of builds) if (!existsSync(dir)) throw new Error(`${dir} does not exist (build first)`);
  return secretsIn(builds.flatMap(filesIn));
});

// Vite puts every VITE_ setting into the browser code, so those must be public
// by nature, and anything else in a committed env file is a server setting
// that should not be in the repo at all.
check('Only public settings in any committed env file', () => {
  const found = [];
  for (const path of tracked.filter((p) => /(^|\/)\.env(\.|$)/.test(p))) {
    readFileSync(path, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
        if (!m || !m[2].trim()) return;
        if (!m[1].startsWith('VITE_')) found.push(`${path}:${i + 1}  ${m[1]} is not a VITE_ setting, so it is a server setting`);
        else if (/SECRET|SERVICE|PRIVATE|PASSWORD|TOKEN/i.test(m[1])) found.push(`${path}:${i + 1}  ${m[1]} would be sent to every browser`);
      });
  }
  return found;
});

// This repository is public (CLAUDE.md: the board's addresses live only in
// the NOTIFY_TO secret). A personal or government mailbox in a tracked file
// is a person's address published to the world.
check('No personal email addresses in this public repository', () => {
  const personal = /[A-Za-z0-9._%+-]+@(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm)\.[a-z.]{2,6}\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.gov\b/gi;
  const found = [];
  for (const path of tracked) {
    if (BINARY.test(path) || path === 'package-lock.json' || path === 'scripts/security.mjs' || !existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    if (text.includes('\0')) continue;
    for (const m of text.matchAll(personal)) found.push(`${path}:${text.slice(0, m.index).split('\n').length}  an address at ${m[0].split('@')[1]}`);
  }
  return found;
});

// Everything people type is shown as text. These turn text into HTML or code.
check('No raw HTML or text run as code', () => {
  const risky = /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\s*\(|\beval\s*\(|new Function\s*\(/g;
  const found = [];
  for (const path of siteCode) {
    const text = code(path);
    const allowed = RAW_HTML_ALLOWED[path] ?? [];
    const seen = {};
    for (const m of text.matchAll(risky)) {
      const what = m[0].replace(/\s+/g, ' ');
      seen[what] = (seen[what] ?? 0) + 1;
      // The allowed use is allowed once: a second one in the same file is new.
      if (allowed.includes(what) && seen[what] === 1) continue;
      found.push(`${path}:${text.slice(0, m.index).split('\n').length}  ${what}`);
    }
  }
  return found;
});

// rel="noreferrer" also cuts the new tab off from this page, so either word passes.
check('Links that open a new tab use rel="noopener" or rel="noreferrer"', () => {
  const found = [];
  for (const path of siteCode.filter((p) => p.startsWith('src/'))) {
    const text = code(path);
    const lineOf = (index) => text.slice(0, index).split('\n').length;
    for (const m of text.matchAll(/target=(?:"_blank"|\{['"]_blank['"]\})/g)) {
      const start = text.lastIndexOf('<', m.index);
      const end = text.slice(m.index).search(/[^=]>/) + m.index;
      if (!/rel=["{][^>]*(?:noopener|noreferrer)/.test(text.slice(start, end + 2))) found.push(`${path}:${lineOf(m.index)}  no rel="noopener noreferrer"`);
    }
    for (const m of text.matchAll(/window\.open\s*\(([^;]*)/g)) {
      if (!/noopener|noreferrer/.test(m[1])) found.push(`${path}:${lineOf(m.index)}  window.open without noopener`);
    }
  }
  return found;
});

check('Every table made in the migrations has row-level security', () => {
  const name = (s) => s.trim().replace(/\s+(cascade|restrict)$/i, '').replace(/^public\./i, '').replace(/"/g, '').toLowerCase();
  const tables = new Map();
  const secured = new Set();
  for (const { path, sql } of migrations) {
    for (const m of sql.matchAll(/create table (?:if not exists )?((?:public\.)?(?:"[^"]+"|\w+))(?![\w.])/gi)) tables.set(name(m[1]), path);
    for (const m of sql.matchAll(/drop table (?:if exists )?([^;]+);/gi)) for (const t of m[1].split(',')) tables.delete(name(t));
    for (const m of sql.matchAll(/alter table (?:if exists )?(?:only )?((?:public\.)?(?:"[^"]+"|\w+)) enable row level security/gi)) secured.add(name(m[1]));
    for (const m of sql.matchAll(/foreach \w+ in array array\[([^\]]+)\] loop([\s\S]*?)end loop/gi)) {
      if (/enable row level security/i.test(m[2])) for (const t of m[1].split(',')) secured.add(name(t.replace(/'/g, '')));
    }
  }
  return [...tables].filter(([t]) => !secured.has(t)).map(([t, path]) => `public.${t} (created in ${path}) has no "enable row level security"`);
});

// A security definer function runs with the owner's rights; without a fixed
// search_path a caller can make it run their own code.
check('Every security definer function sets search_path', () =>
  [...databaseFunctions()].filter(([, f]) => f.definer && !/set\s+search_path/i.test(f.attributes)).map(([n, f]) => `${n} in ${f.path}`),
);

// Signed-in members can call every admin_ function through the API, so the
// function itself has to turn non-admins away.
check('Every admin_ database function checks is_admin()', () =>
  [...databaseFunctions()]
    .filter(([n, f]) => n.startsWith('admin_') && f.definer && !/is_admin\s*\(\s*\)/i.test(f.body))
    .map(([n, f]) => `${n} in ${f.path} runs with owner rights and never calls is_admin()`),
);

check('Only the listed storage buckets are public', () => {
  const found = [];
  const splitTop = (s) => {
    const parts = [];
    let depth = 0;
    let quote = false;
    let cur = '';
    for (const ch of s) {
      if (ch === "'") quote = !quote;
      if (!quote && '[('.includes(ch)) depth++;
      if (!quote && '])'.includes(ch)) depth--;
      if (!quote && depth === 0 && ch === ',') {
        parts.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    return [...parts, cur.trim()];
  };
  const isListed = (id) => PUBLIC_BUCKETS.includes(String(id).replace(/'/g, ''));
  for (const { path, sql } of migrations) {
    for (const m of sql.matchAll(/insert into storage\.buckets\s*\(([^)]*)\)\s*values\s*([\s\S]*?)(?:on conflict[^;]*)?;/gi)) {
      const col = splitTop(m[1]).map((c) => c.toLowerCase()).indexOf('public');
      for (const row of m[2].matchAll(/\(((?:[^()]|\([^()]*\))*)\)/g)) {
        const values = splitTop(row[1]);
        if (col >= 0 && /^true$/i.test(values[col] ?? '') && !isListed(values[0])) found.push(`bucket ${values[0]} in ${path} is public and not on the list in scripts/security.mjs`);
      }
    }
    for (const m of sql.matchAll(/update storage\.buckets\s+set[^;]*public\s*=\s*true[^;]*;/gi)) {
      if (!PUBLIC_BUCKETS.some((b) => m[0].includes(`'${b}'`))) found.push(`${path}: ${m[0].slice(0, 80)}`);
    }
  }
  return found;
});

// Each server function holds a service key, a Stripe key or the mail key, so
// it must check who is calling before it uses them.
check('Every server function checks its caller first', () => {
  const found = [];
  const names = readdirSync('supabase/functions').filter((n) => !n.startsWith('_') && existsSync(join('supabase/functions', n, 'index.ts')));
  for (const name of names) {
    const path = `supabase/functions/${name}/index.ts`;
    const rule = GUARDS[name];
    if (!rule) {
      found.push(`${path}: a new function with no entry in GUARDS (scripts/security.mjs). Say who may call it and add its check`);
      continue;
    }
    const text = code(path);
    const start = text.indexOf('Deno.serve(');
    if (start < 0) {
      found.push(`${path}: no Deno.serve handler found (read the function)`);
      continue;
    }
    const handler = text.slice(start);
    const at = handler.search(rule.guard);
    if (at < 0) {
      found.push(`${path}: its caller check is gone or reworded (read the function, then update GUARDS)`);
      continue;
    }
    if (rule.also && handler.search(rule.also) < 0) found.push(`${path}: its second check is gone or reworded (read the function, then update GUARDS)`);
    if (rule.before) {
      const use = handler.search(rule.before);
      if (use >= 0 && use < at) found.push(`${path}: it now does its work before its caller check (read the function)`);
      if (rule.also && use >= 0 && use < handler.search(rule.also)) found.push(`${path}: it now does its work before its second check (read the function)`);
    }
    if (rule.onlyPublicAction) {
      const open = [...handler.slice(0, at).matchAll(/action === '([\w-]+)'/g)].map((m) => m[1]);
      const extra = open.filter((a) => a !== rule.onlyPublicAction);
      if (extra.length) found.push(`${path}: ${extra.join(', ')} can now be called without an admin (only ${rule.onlyPublicAction} is meant to be public)`);
    }
  }
  for (const name of Object.keys(GUARDS)) if (!names.includes(name)) found.push(`GUARDS lists ${name}, which is no longer in supabase/functions (remove its entry)`);
  return found;
});

const passed = results.filter((r) => !r.found.length).length;
if (incomplete) console.log('INCOMPLETE: a security check could not run (above)');
console.log(`Security: ${passed} of ${results.length} checks passed`);
process.exit(incomplete ? 2 : passed === results.length ? 0 : 1);
