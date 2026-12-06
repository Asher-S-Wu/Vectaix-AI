const locks = (globalThis.__vectaixProjectMutations ??= new Map());
export async function withProjectLock(userId, projectId, operation) {
  const key = `${userId}:${projectId}`, prev = locks.get(key) ?? Promise.resolve();
  let release; const turn = new Promise((r) => { release = r; });
  locks.set(key, turn); await prev;
  try { return await operation(); } finally { release(); if (locks.get(key) === turn) locks.delete(key); }
}
