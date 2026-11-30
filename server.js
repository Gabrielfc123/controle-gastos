const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { routeApi } = require('./handlers/router');
const { frontendHeaders } = require('./lib/http');

const envPath = path.join(__dirname, '.env.local');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);

const frontendPath = path.join(__dirname, 'frontend', 'index.html');
const port = Number(process.env.PORT || 3000);
const maxBodyBytes = 64 * 1024;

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
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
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
    method: req.method, headers: req.headers, query: Object.fromEntries(url.searchParams), body,
  }, response);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname.startsWith('/api/')) return await serveApi(url, req, res);
    if (!['/', '/reset-password', '/confirm-email'].includes(url.pathname)) {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const html = await fs.promises.readFile(frontendPath);
    res.writeHead(200, { ...frontendHeaders, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : html);
  } catch (error) {
    console.error('Falha no servidor local:', error.code || error.name);
    if (!res.headersSent) responseFor(res).status(500).json({ error: 'Erro interno do servidor' });
    else res.destroy();
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Servidor rodando em http://localhost:${port}`));
