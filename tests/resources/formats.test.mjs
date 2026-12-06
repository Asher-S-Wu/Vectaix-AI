import assert from 'node:assert/strict';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import ExcelJS from 'exceljs';
import { zipStream, readZip, extractZipFile, assetPath } from '../../lib/server/skills/archive.mjs';
import { encryptBackup, decryptBackup } from '../../lib/server/backups/crypto.mjs';
import { safeSettings, safeConversation, nextScheduleRun, rewriteReferences, validateDependencies, selectSections } from '../../lib/server/backups/snapshot.mjs';

test('ZIP 加密备份往返、脱敏/计划/依赖校验及 Excel/CSV/文档解析器 Worker', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vrelay-archive-'));
  try {
    const enc = path.join(dir, 'backup.vxb'), dec = path.join(dir, 'archive.zip'), bin = Buffer.from([0, 255, 16, 10]);
    await encryptBackup(zipStream([{ name: 'SKILL.md', buffer: Buffer.from('# 测试技能') }, { name: 'assets/样本.bin', buffer: bin }]), enc, 'correct-horse-battery');
    const rawEnc = await readFile(enc);
    assert.ok(rawEnc.subarray(0, 8).toString() === 'VRELAY01' && !rawEnc.includes(Buffer.from('测试技能')));
    await decryptBackup(enc, dec, 'correct-horse-battery');
    const entries = await readZip(await readFile(dec));
    assert.deepEqual([entries.get('SKILL.md').toString(), entries.get('assets/样本.bin')], ['# 测试技能', bin]);
    await assert.rejects(() => decryptBackup(enc, path.join(dir, 'w.zip'), 'wrong-password'), /密码错误/);
    rawEnc[45] ^= 1; await writeFile(path.join(dir, 'tampered.vxb'), rawEnc);
    await assert.rejects(() => decryptBackup(path.join(dir, 'tampered.vxb'), path.join(dir, 't.zip'), 'correct-horse-battery'), /密码错误/);

    for (const bad of ['../secret', '/root/key', 'C:/secret', 'a\\b', 'a/../b']) assert.throws(() => assetPath(bad));
    const chunks = []; for await (const c of zipStream([{ name: 'large.txt', buffer: Buffer.alloc(10000) }])) chunks.push(c);
    await assert.rejects(() => readZip(Buffer.concat(chunks), { maxBytes: 100 }), /过大/);

    const archive = path.join(dir, 'source.zip');
    await pipeline(zipStream([{ name: 'safe/x', buffer: Buffer.alloc(1024 * 1024, 42) }]), createWriteStream(archive));
    const file = (await extractZipFile(archive, path.join(dir, 'out'))).get('safe/x');
    assert.deepEqual([file.size, (await readFile(file.path))[1000], file.buffer], [1024 * 1024, 42, undefined]);
    await assert.rejects(() => extractZipFile(archive, path.join(dir, 'big'), { maxBytes: 100 }), /大小限制/);
    const rawZip = await readFile(archive);
    for (let off = 0; (off = rawZip.indexOf(Buffer.from('safe/x'), off)) !== -1; off += 6) rawZip.write('../bad', off);
    await writeFile(path.join(dir, 'bad.zip'), rawZip);
    await assert.rejects(() => extractZipFile(path.join(dir, 'bad.zip'), path.join(dir, 'unsafe')), /invalid relative path|非法文件路径/);
  } finally { await rm(dir, { recursive: true, force: true }); }

  const res = safeSettings({ nickname: '用户', permissions: { browser: true }, providerKey: 'SECRET', assistant: { name: '助手', token: 'SECRET' }, systemPrompts: [{ name: 'a', content: 'b', secret: 'SECRET' }] });
  assert.deepEqual([JSON.stringify(res).includes('SECRET'), res.permissions, safeSettings({ chatMediaSettings: { image: { model: 'gpt-image-2.5' } } }).chatMediaSettings], [false, undefined, undefined]);
  assert.equal(JSON.stringify(safeConversation({ _id: 'id', messages: [{ role: 'model', content: 'hello', providerState: { secret: 'SECRET' }, tools: [{ cookie: 'SECRET' }] }], browserState: 'SECRET' })).includes('SECRET'), false);
  assert.equal(nextScheduleRun({ frequency: 'daily', hour: 2, minute: 0 }, new Date('2026-09-10T00:00:00Z')).toISOString(), '2026-09-10T18:00:00.000Z');
  assert.equal(nextScheduleRun({ frequency: 'weekly', weekday: 0, hour: 2, minute: 0 }, new Date('2026-09-10T00:00:00Z')).toISOString(), '2026-09-12T18:00:00.000Z');
  const id = 'fdf21534-b334-4d0e-b67a-339b80121056';
  assert.deepEqual(rewriteReferences({ fileId: id, content: `附件 /api/files/${id}` }, new Map([[id, 'new-id']])), { fileId: 'new-id', content: '附件 /api/files/new-id' });
  const manifest = { selection: ['conversations'], projects: [], conversations: [{ projectId: 'abc', messages: [] }], files: [], documents: [], settings: null };
  assert.throws(() => validateDependencies(manifest), /同时选择/);
  manifest.conversations = [{ messages: [{ content: `参考 /api/files/${id}` }] }];
  assert.throws(() => validateDependencies(manifest), /文件/);
  for (const bad of [['skills'], ['memories']]) assert.throws(() => selectSections(bad), /有效的备份/);

  const wb = new ExcelJS.Workbook(), sheet = wb.addWorksheet('数据');
  sheet.addRows([['名称', '金额', '合计'], ['中文,引号"和换行\n第二行', 42, { formula: 'B2*2', result: 84 }]]);
  sheet.getRow(1).font = { bold: true }; sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const buffer = Buffer.from(await wb.xlsx.writeBuffer()), loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer); const ws = loaded.getWorksheet('数据');
  assert.deepEqual([ws.getCell('C2').result, ws.getRow(1).font.bold, ws.views[0].ySplit], [84, true, 1]);
  const worker = new Worker(new URL('../../lib/server/workbench/documentParser.cjs', import.meta.url), { workerData: { buffer, extension: 'xlsx' } });
  try {
    const parsed = await new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); worker.once('exit', c => { if (c !== 0) reject(new Error(`退出：${c}`)); }); });
    assert.deepEqual([parsed.error, parsed.tables[0].rows[1].values], [undefined, ['中文,引号"和换行\n第二行', 42, 84]]);
  } finally { await worker.terminate(); }

  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ useSharedStrings: true, useStyles: true }), sw = writer.addWorksheet('流式数据');
  sw.addRow(['名称', '数量']).commit(); sw.addRow(['测试数据', 123]).commit(); sw.commit(); await writer.commit();
  const reader = new ExcelJS.Workbook(); await reader.xlsx.load(writer.stream.toBuffer());
  const rows = []; reader.getWorksheet('流式数据').eachRow(r => rows.push(r.values.slice(1)));
  assert.deepEqual(rows, [['名称', '数量'], ['测试数据', 123]]);
  const csvWb = new ExcelJS.Workbook(); csvWb.addWorksheet('数据').addRows([['名称', '数量'], ['中文,"引号"\n第二行', 123]]);
  const csvParsed = await new ExcelJS.Workbook().csv.read(Readable.from([await csvWb.csv.writeBuffer()]));
  assert.deepEqual([csvParsed.getRow(1).values.slice(1), csvParsed.getRow(2).values.slice(1)], [['名称', '数量'], ['中文,"引号"\n第二行', 123]]);
});
