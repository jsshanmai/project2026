import { loadStore } from '../dataStore.js';

export async function servePlaceholder(pathname, res) {
  const parts = pathname.split('/').filter(Boolean);
  const type = parts[2] || 'product';
  const id = (parts[3] || 'default').replace(/\.svg$/, '');
  const store = await loadStore();
  const product =
    store.products.find((item) => item.id === id) ||
    store.products.find((item) => item.id === store.generatedContent.find((content) => content.id === id)?.productId) ||
    store.products[0];

  const svg = type === 'cover' ? coverSvg({ id, product }) : productSvg({ id, product });
  res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(svg);
}

function productSvg({ id, product }) {
  const title = escapeXml(product?.name || id);
  const category = escapeXml(product?.category || '产品素材');
  const hue = colorFromId(id);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
      <stop offset="0%" stop-color="hsl(${hue}, 58%, 94%)"/>
      <stop offset="100%" stop-color="hsl(${(hue + 35) % 360}, 70%, 86%)"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="18" stdDeviation="18" flood-color="#0f172a" flood-opacity=".18"/>
    </filter>
  </defs>
  <rect width="640" height="480" rx="34" fill="url(#bg)"/>
  <circle cx="122" cy="94" r="58" fill="#ffffff" opacity=".62"/>
  <circle cx="530" cy="390" r="92" fill="#ffffff" opacity=".42"/>
  <g filter="url(#shadow)">
    <rect x="238" y="104" width="164" height="250" rx="34" fill="#f9fafb"/>
    <rect x="272" y="66" width="96" height="70" rx="20" fill="#e2e8f0"/>
    <rect x="268" y="158" width="104" height="92" rx="18" fill="hsl(${hue}, 46%, 52%)"/>
    <rect x="282" y="270" width="76" height="22" rx="11" fill="#dbeafe"/>
  </g>
  <text x="42" y="398" font-family="Microsoft YaHei, Arial" font-size="32" font-weight="700" fill="#111827">${title}</text>
  <text x="42" y="438" font-family="Microsoft YaHei, Arial" font-size="20" fill="#475569">${category} / 企业素材库</text>
</svg>`;
}

function coverSvg({ id, product }) {
  const title = escapeXml(product?.name || '内容封面');
  const hue = colorFromId(id);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1200">
  <defs>
    <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
      <stop offset="0%" stop-color="#fff7ed"/>
      <stop offset="48%" stop-color="hsl(${hue}, 68%, 92%)"/>
      <stop offset="100%" stop-color="#eef2ff"/>
    </linearGradient>
    <filter id="shadow">
      <feDropShadow dx="0" dy="28" stdDeviation="30" flood-color="#111827" flood-opacity=".16"/>
    </filter>
  </defs>
  <rect width="900" height="1200" rx="44" fill="url(#bg)"/>
  <text x="72" y="132" font-family="Microsoft YaHei, Arial" font-size="42" font-weight="800" fill="#ef4444">小红书种草封面</text>
  <text x="72" y="196" font-family="Microsoft YaHei, Arial" font-size="66" font-weight="900" fill="#111827">${title}</text>
  <g filter="url(#shadow)">
    <rect x="250" y="320" width="400" height="540" rx="72" fill="#ffffff"/>
    <rect x="326" y="270" width="248" height="132" rx="44" fill="#e5e7eb"/>
    <rect x="318" y="446" width="264" height="228" rx="38" fill="hsl(${hue}, 52%, 50%)"/>
    <rect x="350" y="714" width="200" height="48" rx="24" fill="#dbeafe"/>
  </g>
  <text x="72" y="1010" font-family="Microsoft YaHei, Arial" font-size="34" font-weight="700" fill="#111827">真实体验 / 人工审核 / 多平台可发</text>
  <text x="72" y="1070" font-family="Microsoft YaHei, Arial" font-size="28" fill="#475569">由 Auto Social Studio 生成</text>
</svg>`;
}

function colorFromId(id) {
  let acc = 0;
  for (const char of String(id)) acc = (acc + char.charCodeAt(0) * 17) % 360;
  return acc;
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

