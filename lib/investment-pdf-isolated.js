const path = require('node:path');
const fs = require('node:fs/promises');
const { fork } = require('node:child_process');

let activeWorkers = 0;
const busy = () => Object.assign(new Error('O leitor de PDF está ocupado. Tente novamente em instantes.'), {status:429});
const unsupported = () => Object.assign(new Error('Não foi possível ler este PDF. Use o Relatório Mensal Consolidado original da B3.'), {status:422});

async function parsePdfIsolated(bytes) {
  if (activeWorkers >= 2) throw busy();
  activeWorkers++;
  let child;
  let closed;
  let timer;
  let memoryMonitor;
  try {
    child = fork(path.join(__dirname, 'investment-pdf-worker.js'), [], {
      execArgv:['--max-old-space-size=80', '--max-semi-space-size=4'],
      serialization:'advanced',
      stdio:['ignore','ignore','ignore','ipc'],
      // The decoder needs no runtime credentials.
      env: Object.fromEntries(['SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','PATH']
        .filter(name => process.env[name]).map(name => [name, process.env[name]])),
    });
    closed = new Promise(resolve => child.once('close', resolve));
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(unsupported()), 8000);
      if (process.platform === 'linux' && child.pid) {
        // The V8 limit does not cover native allocations and decoded streams.
        memoryMonitor = setInterval(async () => {
          const status = await fs.readFile(`/proc/${child.pid}/status`, 'utf8').catch(() => '');
          const rss = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1]);
          if (rss > 160 * 1024) reject(unsupported());
        }, 80);
      }
      child.once('message', result => {
        if (result?.report) resolve(result.report);
        else reject(result?.message ? Object.assign(new Error(result.message), {status:422}) : unsupported());
      });
      child.once('error', () => reject(unsupported()));
      child.once('exit', () => reject(unsupported()));
      child.send(bytes, error => { if (error) reject(unsupported()); });
    });
  } finally {
    clearTimeout(timer);
    clearInterval(memoryMonitor);
    try {
      if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    }
    finally { activeWorkers--; }
  }
}

module.exports = { parsePdfIsolated };
