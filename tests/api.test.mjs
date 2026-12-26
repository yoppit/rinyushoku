import test from 'node:test';
import assert from 'node:assert/strict';

let instance = 0;
// liff などを差し替え、状態を持たない api.js を読み込み直す
async function setup({ token = 'a.b.c', responses = [], flag = false } = {}) {
  const store = new Map(flag ? [['authRetried', '1']] : []);
  const state = { reloads: 0, fetches: 0, store };
  globalThis.liff = { init: async () => {}, isLoggedIn: () => true, isInClient: () => true, getIDToken: () => token };
  globalThis.sessionStorage = {
    getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
  };
  globalThis.location = { reload: () => { state.reloads += 1; } };
  globalThis.fetch = async () => {
    const body = responses[state.fetches++];
    return { json: async () => body };
  };
  const api = await import(`../docs/js/api.js?${++instance}`);
  return { api, state };
}
const expired = { ok: false, code: 'AUTH_EXPIRED' };
// 決着しなければ 'pending'
const settle = (promise) => Promise.race([
  promise.then(() => 'resolved', (error) => error.code),
  new Promise((resolve) => setTimeout(resolve, 20, 'pending')),
]);

test('IDトークンがnullなら送信せず専用のエラー', async () => {
  const { api, state } = await setup({ token: null });
  assert.equal(await settle(api.callApi('list')), 'NO_ID_TOKEN');
  assert.equal(state.fetches, 0);
});
test('同時の期限切れは回復を共有し、再読み込みは1回', async () => {
  const { api, state } = await setup({ responses: [expired, expired] });
  const results = await Promise.all([settle(api.callApi('list')), settle(api.callApi('add'))]);
  assert.deepEqual(results, ['pending', 'pending']);
  assert.equal(state.reloads, 1);
});
test('回復中に別の応答が来ても再試行の印は消さない', async () => {
  const { api, state } = await setup({ responses: [expired, { ok: true, data: 1 }] });
  await Promise.all([settle(api.callApi('list')), settle(api.callApi('add'))]);
  assert.equal(state.store.has('authRetried'), true);
});
test('再読み込み後も期限切れならあきらめる', async () => {
  const { api, state } = await setup({ responses: [expired], flag: true });
  assert.equal(await settle(api.callApi('list')), 'AUTH_EXPIRED');
  assert.equal(state.reloads, 0);
});
test('期限切れ以外の応答で再試行の印を消す', async () => {
  for (const body of [{ ok: true, data: {} }, { ok: false, code: 'SERVER_ERROR' }, { ok: false, code: 'BAD_REQUEST' }]) {
    const { api, state } = await setup({ responses: [body], flag: true });
    await settle(api.callApi('list'));
    assert.equal(state.store.has('authRetried'), false, JSON.stringify(body));
  }
});

// 30秒のタイマーだけをすぐに発火させる
async function withInstantTimeout(run) {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => original(fn, ms === 30000 ? 0 : ms, ...args);
  try {
    await run();
  } finally {
    globalThis.setTimeout = original;
  }
}
const untilAbort = (signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));

test('応答がなければ30秒で打ち切りSERVER_ERROR', () => withInstantTimeout(async () => {
  const { api } = await setup();
  globalThis.fetch = (url, { signal }) => untilAbort(signal);
  assert.equal(await settle(api.callApi('add')), 'SERVER_ERROR');
}));
test('本文が届かない場合も打ち切る', () => withInstantTimeout(async () => {
  const { api } = await setup();
  globalThis.fetch = async (url, { signal }) => ({ json: () => untilAbort(signal) });
  assert.equal(await settle(api.callApi('list')), 'SERVER_ERROR');
}));
