import { createApp, prepare } from './app.js';
import { migrate, pool } from './db.js';

const port = Number(process.env.PORT || 3333);

await migrate();
await prepare();

const server = createApp().listen(port, () => {
  console.log(`API do Meu Cantinho em http://localhost:${port}${process.env.API_KEY ? ' (com chave de API)' : ''}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
