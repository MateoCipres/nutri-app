// Corre después de `vite build`: falla si en dist/ quedó algo con forma de clave (Google/Gemini, OpenAI, GitHub, AWS,
// claves privadas) o el valor de alguna variable *_API_KEY / *_SECRET / *_TOKEN del entorno del build.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath: en Windows `new URL(...).pathname` da "/C:/..." y readdirSync terminaba en "C:\C:\...".
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const PATTERNS = [
  ['Google / Gemini API Key', /AIza[0-9A-Za-z_-]{35}/],
  ['OpenAI / Anthropic key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/],
  ['Groq API Key', /\bgsk_[A-Za-z0-9]{40,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Clave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];
const envValues = Object.entries(process.env)
  .filter(([k, v]) => /(API_?KEY|SECRET|TOKEN|PASSWORD)/i.test(k) && v && v.length >= 12)
  .map(([k, v]) => [k, v]);

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(DIST);

const hits = [];
for (const f of files) {
  if (!/\.(js|mjs|css|html|json|webmanifest|txt|map|svg)$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  for (const [name, re] of PATTERNS) if (re.test(text)) hits.push(`${f.replace(DIST, 'dist' + sep)}: ${name}`);
  for (const [k, v] of envValues) if (text.includes(v)) hits.push(`${f.replace(DIST, 'dist' + sep)}: valor de ${k}`);
}

if (hits.length) {
  console.error(`\n✖ Hay claves en dist/ (no se puede publicar):\n  ${hits.join('\n  ')}\n`);
  process.exit(1);
}
console.log(`✔ Sin API Keys ni secretos en dist/ (${files.length} archivos revisados).`);
