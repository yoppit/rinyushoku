import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import logic from '../gas/logic.js';
import { nextAuthStep } from '../docs/js/api.js';

const users = { Uaaa: 'ママ' };
test('許可された人', () => assert.deepEqual(logic.judgeAuth(200, { sub: 'Uaaa' }, users), { ok: true, name: 'ママ' }));
test('未登録は本人のIDを返す', () => assert.deepEqual(logic.judgeAuth(200, { sub: 'Uzzz' }, users), { ok: false, code: 'NOT_REGISTERED', userId: 'Uzzz' }));
test('期限切れ', () => assert.deepEqual(logic.judgeAuth(400, { error_description: 'IdToken expired.' }, users), { ok: false, code: 'AUTH_EXPIRED' }));
test('不正なトークンはIDを返さない', () => assert.deepEqual(logic.judgeAuth(400, { error_description: 'Invalid IdToken.' }, users), { ok: false, code: 'AUTH_INVALID' }));
test('継承プロパティは許可しない', () => assert.equal(logic.judgeAuth(200, { sub: 'toString' }, users).ok, false));
test('subがない応答は不正扱い', () => assert.deepEqual(logic.judgeAuth(200, {}, users), { ok: false, code: 'AUTH_INVALID' }));
test('回復手順', () => {
  assert.equal(nextAuthStep(true, false), 'reload');
  assert.equal(nextAuthStep(false, false), 'relogin');
  assert.equal(nextAuthStep(true, true), 'giveUp');
  assert.equal(nextAuthStep(false, true), 'giveUp');
});

// GASのグローバルを差し替えて doPost を実行する
function post(contents, { status = 200, body = { sub: 'Uaaa' }, props = {} } = {}) {
  const values = { CHANNEL_ID: '1234', ALLOWED_USERS: JSON.stringify(users), ...props };
  const calls = [];
  const logs = [];
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => values[k] ?? null }) },
    UrlFetchApp: {
      fetch: (url, options) => {
        calls.push({ url, options });
        return { getResponseCode: () => status, getContentText: () => JSON.stringify(body) };
      },
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    console: { error: (...args) => logs.push(args.join(' ')) },
  });
  for (const file of ['logic.js', 'Code.js']) {
    vm.runInContext(readFileSync(new URL(`../gas/${file}`, import.meta.url), 'utf8'), context);
  }
  const output = context.doPost({ postData: { contents } });
  return { response: JSON.parse(output.text), calls, logs };
}
const request = (extra) => JSON.stringify({ idToken: 'dummy-token', action: 'me', ...extra });

test('meは呼び名を返し、トークンをLINEで検証する', () => {
  const { response, calls } = post(request());
  assert.deepEqual(response, { ok: true, data: { name: 'ママ' } });
  assert.equal(calls[0].url, 'https://api.line.me/oauth2/v2.1/verify');
  assert.deepEqual({ ...calls[0].options.payload }, { id_token: 'dummy-token', client_id: '1234' });
  assert.equal(calls[0].options.method, 'post');
  assert.equal(calls[0].options.muteHttpExceptions, true);
});
test('未実装のactionはBAD_REQUEST', () => assert.deepEqual(post(request({ action: 'list' })).response, { ok: false, code: 'BAD_REQUEST' }));
test('認証に失敗したらactionを処理しない', () => {
  const { response } = post(request({ action: 'list' }), { body: { sub: 'Uzzz' } });
  assert.deepEqual(response, { ok: false, code: 'NOT_REGISTERED', userId: 'Uzzz' });
});
test('許可リスト未設定は誰も許可しない', () => assert.equal(post(request(), { props: { ALLOWED_USERS: null } }).response.code, 'NOT_REGISTERED'));
test('壊れた本文とトークンなしはBAD_REQUEST', () => {
  for (const contents of ['{', 'null', '{"action":"me"}']) {
    const { response, calls } = post(contents);
    assert.deepEqual(response, { ok: false, code: 'BAD_REQUEST' });
    assert.equal(calls.length, 0);
  }
});
test('内部エラーは詳細を返さず、トークンをログに出さない', () => {
  const { response, logs } = post(request(), { props: { CHANNEL_ID: null } });
  assert.deepEqual(response, { ok: false, code: 'SERVER_ERROR' });
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /dummy-token/);
});
