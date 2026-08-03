import { serve } from '@hono/node-server';
import { app } from './app.js';

const PORT = Number(process.env.PORT ?? 8787);

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`API de Vivienda escuchando en http://localhost:${info.port}`);
});
