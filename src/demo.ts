import { setTimeout } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { DemoConfig } from './config.js';
import { migrateDb, type Database } from './db/client.js';
import { seedSampleData } from './db/sample-data.js';
import { roles } from './db/schema.js';

const resetInterval = 6 * 60 * 60 * 1000;
const retryInterval = 60 * 1000;

function code(value: string) {
  return '<code>' + value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</code>';
}

export function demoDescription(demo: DemoConfig) {
  return [
    '**Demo con datos ficticios; se reinicia periódicamente.**',
    'La base compartida se restablece al arrancar y cada 6 horas. Usa únicamente datos ficticios.',
    `Contraseña pública para los tres roles: ${code(demo.password)}`,
    roles.map((role) => `- **${role}** — ${code(demo.emails[role])}`).join('\n'),
    'Ejecuta `POST /auth/login` con un correo y la contraseña. Copia `accessToken`, abre **Authorize** y pega el token para probar las rutas del rol.',
  ].join('\n\n');
}

export function configureDemo(app: FastifyInstance, db: Database, demo: DemoConfig) {
  const shutdown = new AbortController();
  let resets: Promise<void> | undefined;

  async function resetPeriodically() {
    let delay = resetInterval;
    while (!shutdown.signal.aborted) {
      await setTimeout(delay, undefined, { signal: shutdown.signal }).catch((error: unknown) => {
        if (!shutdown.signal.aborted) throw error;
      });
      if (shutdown.signal.aborted) return;
      try {
        await seedSampleData(db, demo);
        app.log.info('Demo data reset');
        delay = resetInterval;
      } catch (error) {
        app.log.error(error, 'Demo data reset failed');
        delay = retryInterval;
      }
    }
  }

  app.addHook('onReady', async () => {
    await migrateDb(db);
    await seedSampleData(db, demo);
    resets = resetPeriodically();
  });
  app.addHook('preClose', async () => {
    shutdown.abort();
    await resets;
  });
}
