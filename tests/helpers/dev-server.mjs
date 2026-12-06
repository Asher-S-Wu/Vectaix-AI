import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const { default: User } = await import('../../models/User.js');
const mongo = await MongoMemoryServer.create({ instance: { port: 27179, dbName: 'vrelay_ui_test' } });
await mongoose.connect(mongo.getUri());
const password = 'Vrelay-Test-2026!';
for (const email of ['admin@example.test', 'member@example.test']) {
  await User.create({ email, password: await bcrypt.hash(password, 10) });
}
await mongoose.disconnect();

const production = process.argv.includes('--production');
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
  SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
  USERPROFILE: process.env.USERPROFILE, LANG: 'en_US.UTF-8',
  NODE_ENV: production ? 'production' : 'development', NEXT_TELEMETRY_DISABLED: '1',
};
for (const filename of ['.env', '.env.local', '.env.development', '.env.development.local']) {
  let text;
  try { text = await readFile(filename, 'utf8'); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (match) env[match[1]] = '';
  }
}
Object.assign(env, {
  MONGO_URI: mongo.getUri(), APP_SECRETS_KEY: crypto.randomBytes(32).toString('base64'),
  STORAGE_ROOT: await mkdtemp(path.join(os.tmpdir(), 'vrelay-ui-')), ADMIN_EMAILS: 'admin@example.test',
  PUBLIC_APP_URL: 'http://localhost:3100', NEXT_PUBLIC_APP_URL: 'http://localhost:3100',
});

console.log(`UI test database: ${mongo.getUri()}`);
console.log('UI test app: http://localhost:3100');
console.log('Test accounts: admin@example.test / member@example.test');
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', production ? 'start' : 'dev', '--port', '3100'], { env, stdio: 'inherit' });
async function stop() {
  server.kill('SIGTERM');
  await mongo.stop();
  process.exit(0);
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
server.on('exit', async code => { await mongo.stop(); process.exit(code || 0); });
