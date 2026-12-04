const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frontend = path.join(root, 'frontend');
const output = path.join(root, 'dist');
const assets = path.join(output, 'assets');
const urls = new Map();

function read(name) {
  return fs.readFileSync(path.join(frontend, name), 'utf8');
}

function rewriteAssetPaths(content) {
  return content.replace(/\/([a-z-]+\.(?:js|css))(?:\?v=\d+)?/g, (url, name) => urls.get(name) ?? url);
}

function writeAsset(name, content) {
  const extension = path.extname(name);
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 16);
  const file = `${path.basename(name, extension)}.${hash}${extension}`;
  fs.writeFileSync(path.join(assets, file), content);
  urls.set(name, `/assets/${file}`);
}

fs.mkdirSync(assets, { recursive:true });
for (const name of ['design-system.css','app.css','theme.js','investments.css','investments.js']) writeAsset(name, read(name));
writeAsset('app.js', read('app.js'));
writeAsset('app-events.js', rewriteAssetPaths(read('app-events.js')));
fs.writeFileSync(path.join(output, 'index.html'), rewriteAssetPaths(read('index.html')));

const current = new Set([...urls.values()].map(url => path.basename(url)));
for (const item of fs.readdirSync(assets, { withFileTypes:true })) {
  if (item.isFile() && /^[a-z-]+\.[a-f0-9]{16}\.(?:js|css)$/.test(item.name) && !current.has(item.name)) {
    fs.unlinkSync(path.join(assets, item.name));
  }
}
