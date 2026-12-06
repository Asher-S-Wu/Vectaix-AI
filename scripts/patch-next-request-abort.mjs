import { readFile, writeFile } from 'node:fs/promises';

const patches = [
  ['server/body-streams.js', `function replaceRequestBody(base, stream) {
    for(const key in stream){
        let v = stream[key];
        if (typeof v === 'function') {
            v = v.bind(base);
        }
        base[key] = v;
    }
    return base;
}`, `function replaceRequestBody(base, stream) {
    const errorListeners = base.listeners('error');
    for(const key in stream){
        if (key === '_destroy') continue;
        let v = stream[key];
        if (typeof v === 'function') {
            v = v.bind(base);
        }
        base[key] = v;
    }
    for (const listener of errorListeners) base.on('error', listener);
    return base;
}`],
  ['server/next-server.js', `                if (bubblingResult) {
                    throw err;
                }`, `                if (bubblingResult) {
                    throw err;
                }
                if (err?.code === 'ECONNRESET' && req.originalRequest.aborted && req.originalRequest.errored === err) {
                    return true;
                }`],
];

for (const format of ['', 'esm/']) {
  for (const [file, original, patched] of patches) {
    const rel = `${format}${file}`;
    const url = new URL(`../node_modules/next/dist/${rel}`, import.meta.url);
    const source = await readFile(url, 'utf8');
    if (source.includes(patched)) { console.log(`Next.js request abort patch is already applied: ${rel}`); continue; }
    if (!source.includes(original)) throw new Error(`Next.js ${rel} changed; review the request abort patch for this version.`);
    await writeFile(url, source.replace(original, patched));
    console.log(`Applied Next.js request abort patch: ${rel}`);
  }
}
