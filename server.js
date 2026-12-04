const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { routeApi } = require('./handlers/router');
const { frontendHeaders } = require('./lib/http');
const { maxBase64Length } = require('./lib/investments');

const maxBodyBytes = 64 * 1024;
const html = ['index.html', 'text/html; charset=utf-8'];
const assets = new Map([
  ['/', html], ['/reset-password', html], ['/confirm-email', html],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/app-events.js', ['app-events.js', 'text/javascript; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/design-system.css', ['design-system.css', 'text/css; charset=utf-8']],
  ['/theme.js', ['theme.js', 'text/javascript; charset=utf-8']],
  ['/investments.css', ['investments.css', 'text/css; charset=utf-8']],
  ['/investments.js', ['investments.js', 'text/javascript; charset=utf-8']],
]);

function responseFor(res) {
  return {
    status(code) { res.statusCode = code; return this; },
    setHeader(name, value) { res.setHeader(name, value); return this; },
    end() { res.end(); },
    json(data) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(data));
    },
  };
}

async function serveApi(url, req, res) {
  const response = responseFor(res);
  const bodyLimit = req.method === 'POST' && url.pathname === '/api/investments' ? maxBase64Length + 1024 : maxBodyBytes;
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) {
      response.setHeader('Connection', 'close');
      response.status(413).json({ error: 'Corpo da requisição muito grande' });
      return;
    }
    chunks.push(chunk);
  }

  let body;
  if (chunks.length) {
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return response.status(400).json({ error: 'JSON inválido' }); }
  }
  return routeApi(url.pathname.slice('/api/'.length), {
    method: req.method, headers: req.headers, remoteAddress: req.socket.remoteAddress,
    query: Object.fromEntries(url.searchParams), body,
  }, response);
}

function createServer({ built = false } = {}) {
  const frontend = path.join(__dirname, built ? 'dist' : 'frontend');
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await serveApi(url, req, res);
      const versioned = built && /^\/assets\/[a-z-]+\.[a-f0-9]{16}\.(?:js|css)$/.test(url.pathname);
      const asset = versioned
        ? [url.pathname.slice(1), url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8']
        : assets.get(url.pathname);
      if (!asset) {
        res.writeHead(404).end();
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      const content = await fs.promises.readFile(path.join(frontend, asset[0])).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (!content) return res.writeHead(404).end();
      res.writeHead(200, {
        ...frontendHeaders,
        'Content-Type': asset[1],
        'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      console.error('Falha no servidor local:', error.code || error.name);
      if (!res.headersSent) responseFor(res).status(500).json({ error: 'Erro interno do servidor' });
      else res.destroy();
    }
  });
}

if (require.main === module) {
  const envPath = path.join(__dirname, '.env.local');
  if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
  const server = createServer();
  server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => {
    console.log(`Servidor rodando em http://localhost:${server.address().port}`);
  });
}

module.exports = { createServer };
