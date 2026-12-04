const assert = require('node:assert/strict');

async function request(origin, path, options) {
  return fetch(new URL(path, origin), { ...options, redirect:'error', signal:AbortSignal.timeout(15_000) });
}

async function main() {
  const origin = new URL(process.argv[2]);
  assert.ok(origin.protocol === 'https:' || ['127.0.0.1','localhost'].includes(origin.hostname), 'Use HTTPS or localhost');
  assert.equal(origin.origin + '/', origin.href, 'Provide the site origin');
  const response = await request(origin, '/');
  assert.equal(response.status, 200);
  const policy = response.headers.get('content-security-policy') || '';
  const scripts = policy.match(/(?:^|;\s*)script-src\s+([^;]+)/)?.[1];
  assert.ok(scripts && !/unsafe-inline|unsafe-eval/.test(scripts), 'Expected a restrictive script policy');
  const html = await response.text();
  const entry = html.match(/src="(\/assets\/app\.[\da-f]{16}\.js)"/)?.[1];
  assert.ok(entry, 'Expected a fingerprinted entry script');
  const app = await request(origin, entry);
  assert.equal(app.status, 200);
  assert.match(app.headers.get('cache-control') || '', /\bimmutable\b/);
  await app.body?.cancel();

  const year = new Date().getUTCFullYear();
  const privatePaths = ['/api/auth/session',`/api/cashflow?year=${year}`,'/api/expenses','/api/incomes','/api/investments'];
  await Promise.all(privatePaths.map(async path => {
    const result = await request(origin, path);
    assert.equal(result.status, 401, path);
    assert.match(result.headers.get('cache-control') || '', /no-store/, path);
    await result.body?.cancel();
  }));
  console.log('HTML e assets verificados. As rotas privadas exigem sessão e usam no-store.');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
