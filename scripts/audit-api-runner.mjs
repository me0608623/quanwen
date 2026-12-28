// Executed in the assembled API runtime as its unprivileged user.
// Validate package links without loading the application or reading credentials.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { verifyRuntime } from './audit-runtime.mjs';

const installed = [];
for (const name of readdirSync('node_modules')) {
  if (name.startsWith('.')) continue;
  if (name.startsWith('@')) {
    for (const sub of readdirSync('node_modules/' + name)) installed.push(name + '/' + sub);
  } else {
    installed.push(name);
  }
}
const count = verifyRuntime(JSON.parse(readFileSync('package.json', 'utf8')), installed);
for (const file of ['dist/main.js', 'scripts/ensure-enum-values.sql',
  ...installed.map(name => 'node_modules/' + name + '/package.json')]) {
  if (!statSync(file).isFile()) throw new Error('Incomplete API runtime');
}
console.log('Verified API runtime packages', count, 'required,', installed.length - count, 'optional');
