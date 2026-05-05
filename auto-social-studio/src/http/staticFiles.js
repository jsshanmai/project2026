import { promises as fs } from 'node:fs';
import path from 'node:path';
import { paths } from '../dataStore.js';
import { sendText } from './httpUtils.js';

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

export async function serveStatic({ req, res, publicDir }) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let filePath = decodeURIComponent(url.pathname);
  if (filePath === '/') filePath = '/index.html';

  const absolute = path.normalize(path.join(publicDir, filePath));
  if (!absolute.startsWith(publicDir)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(absolute);
    res.writeHead(200, { 'Content-Type': contentType(absolute) });
    res.end(data);
  } catch {
    const index = await fs.readFile(path.join(publicDir, 'index.html'));
    res.writeHead(200, { 'Content-Type': mimeTypes['.html'] });
    res.end(index);
  }
}

export async function serveGeneratedAsset({ req, res }) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const fileName = path.basename(decodeURIComponent(url.pathname));
  const absolute = path.join(paths.generatedDir, fileName);

  try {
    const data = await fs.readFile(absolute);
    res.writeHead(200, { 'Content-Type': contentType(absolute) });
    res.end(data);
  } catch {
    sendText(res, 404, 'Not Found');
  }
}

export async function serveLocalAsset({ req, res }) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const relative = decodeURIComponent(url.pathname.replace(/^\/local-assets\/?/, ''));
  const absolute = path.normalize(path.join(paths.localAssetsDir, relative));
  if (!absolute.startsWith(paths.localAssetsDir)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(absolute);
    res.writeHead(200, { 'Content-Type': contentType(absolute) });
    res.end(data);
  } catch {
    sendText(res, 404, 'Not Found');
  }
}

function contentType(filePath) {
  return mimeTypes[path.extname(filePath)] || 'application/octet-stream';
}
