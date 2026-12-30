import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, getOrCreateSecret } from './db.js';
import { createApp } from './app.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);

const db = await createDb();
const downloadSecret = await getOrCreateSecret(db, process.env.DOWNLOAD_TOKEN_SECRET);
const app = createApp({ db, downloadSecret, serveClient: true });

app.listen(port, '0.0.0.0', () => {
  console.log(`ScanFlow listening on http://127.0.0.1:${port}`);
  console.log(`Serving ${path.join(root, '..')}`);
});
