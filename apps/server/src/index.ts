import { execFile } from 'node:child_process';
import { createServer } from './api/server.js';
import { tcpCheck } from './application/network-probe.js';
import { loadConfig } from './config/env.js';

function openBrowserUrl(url: string): void {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => undefined);
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => undefined);
  } else {
    execFile('xdg-open', [url], () => undefined);
  }
}

async function main(): Promise<void> {
  const noBrowser = process.argv.includes('--no-browser');
  const config = loadConfig();
  const url = `http://localhost:${config.port}`;

  // If another instance is already serving on this port, simply open the UI tab and exit cleanly.
  if (config.port > 0 && (await tcpCheck('127.0.0.1', config.port, 500))) {
    if (config.openBrowser && !noBrowser) {
      openBrowserUrl(url);
    }
    return;
  }

  const bundle = await createServer(config);
  bundle.startBackgroundTasks();

  const shutdown = (): void => {
    void bundle.stopBackgroundTasks().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await bundle.app.listen({ host: bundle.listenHost, port: config.port });
  bundle.app.log.info(
    { url, listenHost: bundle.listenHost, port: config.port },
    'Gestionnaire Réseau V2 démarré',
  );

  if (config.openBrowser && !noBrowser) {
    setTimeout(() => openBrowserUrl(url), 800);
  }
}

main().catch((err) => {
  console.error('Échec du démarrage du Gestionnaire Réseau V2 :', err);
  process.exit(1);
});
