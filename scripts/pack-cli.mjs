// The npx archive contains compiled JS and an exact runtime lock, never a developer's .env or node_modules.
import { lstatSync, cpSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const stage = 'release/package';
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage + '/server', { recursive: true });
const { name, version, engines, license, description, repository, homepage } = pkg;
writeFileSync(
  stage + '/package.json',
  JSON.stringify(
    { name, version, engines, license, description, repository, homepage, bin: { 'navermail-mcp': 'cli.mjs' } },
    null,
    2,
  ),
);
cpSync('bin/cli.mjs', stage + '/cli.mjs');
cpSync('LICENSE', stage + '/LICENSE');
cpSync('README.md', stage + '/README.md');
const compiled = 'release/compiled';
rmSync(compiled, { recursive: true, force: true });
execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build', '--', '--outDir', compiled], { stdio: 'inherit' });
cpSync(compiled, stage + '/server/dist', {
  recursive: true,
  filter: (p) => lstatSync(p).isDirectory() || p.endsWith('.js'),
});
for (const [src, dst] of [
  ['package.json', 'manifest.json'],
  ['package-lock.json', 'lock.json'],
  ['fly.toml', 'fly.toml'],
  ['.env.example', 'env.example'],
]) {
  cpSync(src, stage + '/server/' + dst);
}
writeFileSync(
  stage + '/server/Dockerfile',
  `FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit
COPY dist ./dist
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0
USER node
EXPOSE 8787
CMD ["node","dist/index.js"]
`,
);
execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--pack-destination', '..'], {
  cwd: stage,
  stdio: 'inherit',
});
renameSync(`release/${name}-${version}.tgz`, 'release/mcp.tgz');
