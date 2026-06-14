/**
 * Re-render a completed job using the fixed render_pdf.py
 * Usage: node rerender_job.mjs <jobId>
 */
import mysql from 'mysql2/promise';
import { execSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';

const JOB_ID = process.argv[2] || 'doiR5uZYLxzuaAMF';
const PROJECT_DIR = '/home/ubuntu/agent-protocol-demo';
const TMP_DIR = '/tmp/rerender_' + JOB_ID;

fs.mkdirSync(TMP_DIR, { recursive: true });

const conn = await mysql.createConnection(process.env.DATABASE_URL);

// 1. Fetch job info
const [[job]] = await conn.execute(
  'SELECT id, sourceFileKey, targetLanguage FROM transcreation_jobs WHERE id = ?',
  [JOB_ID]
);
console.log('Job:', job);

// 2. Fetch all translation units
const [units] = await conn.execute(
  `SELECT pageNumber, regionId, sourceText,
    COALESCE(finalText, wordsmitheRevision, firstTranslation) as translatedText,
    bbox, style
   FROM translation_units
   WHERE jobId = ?
   ORDER BY pageNumber, regionId`,
  [JOB_ID]
);
console.log(`Fetched ${units.length} translation units`);

// Parse bbox and style JSON, flatten style fields for renderer
const translations = units.map(u => {
  const bbox = typeof u.bbox === 'string' ? JSON.parse(u.bbox) : (u.bbox || null);
  const style = typeof u.style === 'string' ? JSON.parse(u.style) : (u.style || {});
  return {
    pageNumber: u.pageNumber,
    regionId: u.regionId,
    sourceText: u.sourceText,
    translatedText: u.translatedText,
    bbox,
    fontSize: style.fontSize || 11,
    fontName: style.fontName || 'Arial',
    bold: Boolean(style.bold),
    italic: Boolean(style.italic),
    color: style.color || '#000000',
    alignment: style.alignment || 'left',
  };
});

// 3. Download source PDF from S3 via presigned GET URL
const FORGE_URL = process.env.BUILT_IN_FORGE_API_URL.replace(/\/+$/, '');
const FORGE_KEY = process.env.BUILT_IN_FORGE_API_KEY;

// Get presigned GET URL
const presignUrl = `${FORGE_URL}/v1/storage/presign/get?path=${encodeURIComponent(job.sourceFileKey)}`;
const presignResp = await fetch(presignUrl, { headers: { Authorization: `Bearer ${FORGE_KEY}` } });
if (!presignResp.ok) {
  const msg = await presignResp.text();
  throw new Error(`Presign failed (${presignResp.status}): ${msg}`);
}
const { url: sourceUrl } = await presignResp.json();
console.log('Downloading source from presigned URL...');

const sourcePdfPath = path.join(TMP_DIR, 'source.pdf');
await downloadFile(sourceUrl, sourcePdfPath, null);
console.log('Source PDF downloaded:', fs.statSync(sourcePdfPath).size, 'bytes');

// 4. Write translations JSON
const translationsPath = path.join(TMP_DIR, 'translations.json');
fs.writeFileSync(translationsPath, JSON.stringify(translations, null, 2));

// 5. Run the fixed renderer
const outputPath = path.join(TMP_DIR, 'output.pdf');
console.log('Running render_pdf.py...');
const result = spawnSync('python3', [
  path.join(PROJECT_DIR, 'server/render_pdf.py'),
  sourcePdfPath,
  translationsPath,
  outputPath,
  job.targetLanguage || 'ja',
], { stdio: 'inherit', timeout: 300_000 });

if (result.status !== 0) {
  console.error('Renderer failed with status:', result.status);
  process.exit(1);
}

const outputSize = fs.statSync(outputPath).size;
console.log('Output PDF size:', outputSize, 'bytes');

// 6. Copy to /tmp for inspection
const finalPath = `/tmp/rerendered_${JOB_ID}.pdf`;
fs.copyFileSync(outputPath, finalPath);
console.log('Output saved to:', finalPath);

await conn.end();

function downloadFile(url, dest, apiKey) {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? https : http;
    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const req = proto.get(url, { headers }, res => {
      if (res.statusCode === 302 || res.statusCode === 301) {
        return downloadFile(res.headers.location, dest, apiKey).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on('finish', resolve);
      out.on('error', reject);
    });
    req.on('error', reject);
  });
}
