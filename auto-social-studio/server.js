import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './src/http/apiRoutes.js';
import { sendJson } from './src/http/httpUtils.js';
import { serveGeneratedAsset, serveLocalAsset, serveStatic } from './src/http/staticFiles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const port = Number(process.env.PORT || 4173);

const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) {
      await handleApi(req, res);
      return;
    }

    if (req.url.startsWith('/generated-assets/')) {
      await serveGeneratedAsset({ req, res });
      return;
    }

    if (req.url.startsWith('/local-assets/')) {
      await serveLocalAsset({ req, res });
      return;
    }

    await serveStatic({ req, res, publicDir });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: error.message || '服务器错误'
    });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Auto Social Studio running at http://127.0.0.1:${port}`);
});
