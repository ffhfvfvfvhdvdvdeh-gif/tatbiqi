// npm run secrets:push
// Saves the production secrets on Cloudflare with `wrangler secret put`, passing each value through stdin
// so it never appears on screen. Run after the first `npm run deploy` (the Worker must exist).
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readVars, setVar } from './dev-vars.mjs';

let vars = readVars();
const telegram = Boolean(vars.BOT_TOKEN);
if (telegram && !vars.WEBHOOK_SECRET) {
  setVar('WEBHOOK_SECRET', randomBytes(24).toString('hex'));
  vars = readVars();
}
// WhatsApp mode (docs/7-whatsapp-mode.md): without a bot the owner signs in to /admin with a password.
// Missing → a random one is created and saved in .dev.vars (read it there; it is never printed).
if (!telegram && !vars.ADMIN_PASSWORD) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const part = () => [...randomBytes(4)].map((b) => alphabet[b % alphabet.length]).join('');
  setVar('ADMIN_PASSWORD', `${part()}-${part()}-${part()}`);
  vars = readVars();
  console.log('ADMIN_PASSWORD: created and saved in .dev.vars (open the file to read it and give it to the owner)');
}

const secrets = {
  // A separate random key for the live site: sessions signed on a laptop never work in production.
  SESSION_SECRET: randomBytes(32).toString('hex'),
  // Telegram is optional: its secrets are required only when a bot token is set.
  ...(telegram ? { BOT_TOKEN: vars.BOT_TOKEN, WEBHOOK_SECRET: vars.WEBHOOK_SECRET, ADMIN_IDS: vars.ADMIN_IDS } : {}),
  ...(vars.ADMIN_PASSWORD ? { ADMIN_PASSWORD: vars.ADMIN_PASSWORD } : {}),
};
if (!telegram) console.log('BOT_TOKEN: not set → Telegram off (WhatsApp mode / password login)');

// Optional advanced overrides (docs/6-combo.md): pushed only when filled in .dev.vars. The built-in add-ons
// (Workers AI, exports, stats, /tv) need no secret at all.
const optional = ['ORDERS_WEBHOOK_URL', 'ORDERS_WEBHOOK_SECRET', 'CAIMEX_API_KEY', 'COHERE_API_KEY'];
for (const name of optional) {
  if (vars[name]) secrets[name] = vars[name];
  else console.log(`${name}: not set (optional override, not needed)`);
}

let failed = false;
for (const [name, value] of Object.entries(secrets)) {
  if (!value) {
    console.log(`${name}: missing in .dev.vars (run npm run bot:check first)`);
    failed = true;
    continue;
  }
  try {
    const output = execFileSync('npx', ['wrangler', 'secret', 'put', name], {
      input: `${value}\n`,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });
    console.log(`${name}: ${/success/i.test(output) ? 'saved' : 'check the Cloudflare dashboard'}`);
  } catch (error) {
    // stderr from wrangler never contains the value (it was sent on stdin), so it is safe to show.
    console.log(`${name}: failed. ${String(error.stderr ?? '').split('\n').filter(Boolean).slice(-2).join(' ')}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
