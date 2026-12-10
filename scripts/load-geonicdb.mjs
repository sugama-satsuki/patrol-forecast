// data/ngsi-ld/*.jsonl を GeonicDB（NGSI-LD）へまとめて登録する
//
//   GEONICDB_TOKEN=... node scripts/load-geonicdb.mjs            # 登録
//   node scripts/load-geonicdb.mjs --dry-run                      # 件数だけ確認
//
// 環境変数
//   GEONICDB_TOKEN  アクセストークン（必須。--dry-run では不要）
//   GEONICDB_URL    既定: https://api.geonicdb.geolonia.com
//   BATCH_SIZE      1回に送る件数。既定: 100

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const CONTEXT = 'https://uri.etsi.org/ngsi-ld/v1/ngsi-ld-core-context.jsonld';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir = path.join(root, 'data', 'ngsi-ld');
const dryRun = process.argv.includes('--dry-run');
const baseUrl = (process.env.GEONICDB_URL ?? 'https://api.geonicdb.geolonia.com').replace(/\/$/, '');
const token = process.env.GEONICDB_TOKEN;
const batchSize = Number(process.env.BATCH_SIZE ?? 100);

if (!dryRun && !token) {
  console.error('GEONICDB_TOKEN を設定してください（件数だけ見るなら --dry-run）');
  process.exit(1);
}

async function send(batch) {
  const res = await fetch(`${baseUrl}/ngsi-ld/v1/entityOperations/upsert?options=update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/ld+json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(batch.map((e) => ({ '@context': CONTEXT, ...e }))),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
if (files.length === 0) {
  console.error('data/ngsi-ld に jsonl がありません。先に python3 scripts/build.py を実行してください');
  process.exit(1);
}

for (const f of files) {
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, f)) });
  let batch = [];
  let n = 0;
  for await (const line of rl) {
    if (!line.trim()) continue;
    batch.push(JSON.parse(line));
    if (batch.length >= batchSize) {
      if (!dryRun) await send(batch);
      n += batch.length;
      batch = [];
    }
  }
  if (batch.length) {
    if (!dryRun) await send(batch);
    n += batch.length;
  }
  console.log(`${f}: ${n} 件${dryRun ? '（送信なし）' : ' 登録'}`);
}
