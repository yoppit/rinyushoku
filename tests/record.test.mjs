import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import logic from '../gas/logic.js';

const input = { id: 'a1', datetime: '2027-01-18T10:00', items: [{ food: ' にんじん ', amount: '小さじ1' }, { food: '', amount: '' }], reaction: 'ふつう', memo: '=1+1' };
const HEADERS = ['ID', '日時', '食材と量(JSON)', '様子', 'メモ', '記録者', '作成日時'];
const PLAN_HEADERS = ['予定日', '食材', 'メモ'];

test('整える', () => assert.deepEqual(logic.validateInput(input).items, [{ food: 'にんじん', amount: '小さじ1' }]));
test('余分な項目は捨て、文字列の前後の空白を除く', () => {
  const result = logic.validateInput({ ...input, id: ' a1 ', memo: ' メモ\n', author: 'なりすまし', items: [{ food: 'かゆ', amount: ' 1 ', extra: 1 }] });
  assert.deepEqual(result, { id: 'a1', datetime: '2027-01-18T10:00', items: [{ food: 'かゆ', amount: '1' }], reaction: 'ふつう', memo: 'メモ' });
});
test('不正な入力', () => {
  for (const bad of [{ ...input, items: [] }, { ...input, items: [{ food: '', amount: '1' }] }, { ...input, reaction: 'x' }, { ...input, datetime: '' }, { ...input, id: '' }, { ...input, memo: 'a'.repeat(501) }, null])
    assert.equal(logic.validateInput(bad), null);
});
test('型や形式が違う入力', () => {
  const item = { food: 'かゆ', amount: '' };
  for (const bad of [
    'text', [], { ...input, id: 1 }, { ...input, id: 'a'.repeat(101) }, { ...input, memo: 1 }, { ...input, items: 'かゆ' },
    { ...input, items: [null] }, { ...input, items: [{ food: 1, amount: '' }] }, { ...input, items: [{ food: 'かゆ' }] },
    { ...input, items: [{ food: '  ', amount: '' }] }, { ...input, items: Array(21).fill(item) },
    { ...input, items: [{ food: 'a'.repeat(51), amount: '' }] }, { ...input, items: [{ food: 'a', amount: 'a'.repeat(31) }] },
    { ...input, datetime: '2027-01-18 10:00' }, { ...input, datetime: '2027-02-30T10:00' }, { ...input, datetime: '2027-01-18T24:00' },
  ]) assert.equal(logic.validateInput(bad), null, JSON.stringify(bad).slice(0, 80));
});
test('上限ちょうどは通る', () => {
  const items = Array(20).fill({ food: 'a'.repeat(50), amount: 'a'.repeat(30) });
  assert.equal(logic.validateInput({ ...input, items, memo: 'a'.repeat(500) }).items.length, 20);
});
test('数式にしない', () => assert.equal(logic.recordToRow(logic.validateInput(input), 'ママ', '2027-01-18 10:01')[4], "'=1+1"));
test('行の全列を文字列として書く', () => assert.deepEqual(logic.recordToRow(logic.validateInput(input), 'ママ', '2027-01-18 10:01'),
  ["'a1", "'2027-01-18 10:00", '\'[{"food":"にんじん","amount":"小さじ1"}]', "'ふつう", "'=1+1", "'ママ", "'2027-01-18 10:01"]));
test('日付セルを読める', () => assert.equal(logic.rowToRecord(['a1', new Date('2027-01-18T01:00:00Z'), '[]', 'ふつう', '', 'ママ', '']).datetime, '2027-01-18T10:00'));
test('手入力の日時を読める', () => assert.equal(logic.rowToRecord(['a1', '2027/1/8 9:05', '[]', '', '', '', '']).datetime, '2027-01-08T09:05'));
test('壊れた行', () => {
  assert.equal(logic.rowToRecord(['', '', '', '', '', '', '']), null);
  assert.deepEqual(logic.rowToRecord(['a1', '2027-01-18 10:00', '{', '', '', '', '']).items, []);
  assert.equal(logic.rowToRecord(['a1', 'きのう', '[]', '', '', '', '']), null);
  assert.equal(logic.rowToRecord(['a1', new Date('x'), '[]', '', '', '', '']), null);
  assert.equal(logic.rowToRecord(['', '2027-01-18 10:00', '[]', '', '', '', '']), null);
});
test('食材の列が想定外のJSONでも読める', () => {
  const items = (json) => logic.rowToRecord(['a1', '2027-01-18 10:00', json, '', '', '', '']).items;
  for (const json of ['null', '1', '{"food":"a"}', '', 5]) assert.deepEqual(items(json), []);
  assert.deepEqual(items('[null,1,{"food":"かゆ"},{"amount":"1"}]'), [{ food: 'かゆ', amount: '' }]);
});
test('二重保存', () => {
  assert.equal(logic.isDuplicate(['a1'], 'a1'), true);
  assert.equal(logic.isDuplicate(['a1'], 'a2'), false);
});

// 列が書式「書式なしテキスト」だと、先頭の ' が値に残る
test('IDの比較は先頭の \' を1つ無視する', () => {
  assert.equal(logic.isDuplicate(["'a1"], 'a1'), true);
  assert.equal(logic.isDuplicate(['a1'], "'a1"), true);
  assert.equal(logic.isDuplicate(["''a1"], 'a1'), false);
});
test('IDの先頭の \' は除き、自由入力の \' は残す', () => {
  const record = logic.rowToRecord(["'a1", '2027-01-18 10:00', '[]', '', "'メモ", "'ママ", '']);
  assert.equal(record.id, 'a1');
  assert.equal(record.memo, "'メモ");
  assert.equal(record.author, "'ママ");
});

test('値に \' が残った行も、日時と食材を読める', () => {
  const record = logic.rowToRecord(["'a1", "'2027-01-18 10:00", '\'[{"food":"かゆ","amount":"1"}]', '', '', '', '']);
  assert.equal(record.datetime, '2027-01-18T10:00');
  assert.deepEqual(record.items, [{ food: 'かゆ', amount: '1' }]);
});

// スプレッドシートの代わり。実物と同じく先頭の ' は値に含めない
function fakeSheet(rows, events) {
  const store = (row) => row.map((v) => (typeof v === 'string' ? v.replace(/^'/, '') : v));
  return {
    rows,
    getLastRow: () => rows.length,
    getRange: (r, c, n, w) => ({ getValues: () => rows.slice(r - 1, r - 1 + n).map((row) => row.slice(c - 1, c - 1 + w)) }),
    appendRow: (row) => { events.push('append'); rows.push(store(row)); },
  };
}
function fakeBook(sheets, events) {
  return {
    sheets,
    timeZone: null,
    getId: () => 'sheet-id',
    getSheetByName: (name) => sheets[name] ?? null,
    insertSheet(name) { return (sheets[name] = fakeSheet([], events)); },
    setSpreadsheetTimeZone(zone) { this.timeZone = zone; },
  };
}
function load({ rows = [], props = {}, book, lockFails = false } = {}) {
  const events = [];
  const logs = [];
  const created = [];
  const values = { CHANNEL_ID: '1234', ALLOWED_USERS: '{"Uaaa":"ママ"}', SPREADSHEET_ID: 'sheet-id', ...props };
  const sheet = fakeSheet([HEADERS, ...rows], events);
  const spreadsheet = book === undefined ? fakeBook({ 記録: sheet }, events) : book;
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => values[k] ?? null, setProperty: (k, v) => { values[k] = v; } }) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"sub":"Uaaa"}' }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ text, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({
      waitLock: () => { if (lockFails) throw new Error('lock timeout'); events.push('lock'); },
      releaseLock: () => events.push('release'),
    }) },
    SpreadsheetApp: {
      openById: (id) => { if (id !== 'sheet-id') throw new Error(`not found: ${id}`); return spreadsheet; },
      create: (name) => { created.push(name); return spreadsheet; },
      flush: () => events.push('flush'),
    },
    console: { error: (...args) => logs.push(args.join(' ')) },
  });
  for (const file of ['logic.js', 'Code.js']) {
    vm.runInContext(readFileSync(new URL(`../gas/${file}`, import.meta.url), 'utf8'), context);
  }
  const post = (extra) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ idToken: 'aaa.bbb.ccc', ...extra }) } }).text);
  return { context, post, sheet, events, logs, created, values, spreadsheet };
}

test('addはロック内で追記し、記録者は認証した呼び名にする', () => {
  const { post, sheet, events } = load();
  const response = post({ action: 'add', record: { ...input, author: 'なりすまし' } });
  const record = { id: 'a1', datetime: '2027-01-18T10:00', items: [{ food: 'にんじん', amount: '小さじ1' }], reaction: 'ふつう', memo: '=1+1', author: 'ママ' };
  assert.deepEqual(response, { ok: true, data: { record } });
  assert.equal(sheet.rows.length, 2);
  assert.match(sheet.rows[1][6], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual(events, ['lock', 'append', 'flush', 'release']);
});
test('同じIDのaddは追記せず、保存済みの記録を成功で返す', () => {
  const { post, sheet, events } = load();
  post({ action: 'add', record: input });
  const response = post({ action: 'add', record: { ...input, memo: '再送' } });
  assert.equal(response.ok, true);
  assert.equal(response.data.record.memo, '=1+1');
  assert.equal(sheet.rows.length, 2);
  assert.equal(events.at(-1), 'release');
});
test('先頭の \' が値に残るシートでも、再送を追記しない', () => {
  const { post, sheet } = load();
  sheet.appendRow = (row) => sheet.rows.push([...row]);
  post({ action: 'add', record: input });
  const response = post({ action: 'add', record: input });
  assert.equal(response.ok, true);
  assert.equal(response.data.record.id, 'a1');
  assert.equal(sheet.rows.length, 2);
  const [listed] = post({ action: 'list' }).data.records;
  assert.equal(listed.datetime, '2027-01-18T10:00');
  assert.deepEqual(listed.items, [{ food: 'にんじん', amount: '小さじ1' }]);
});
test('\' で始まるIDは受け付けない', () => {
  for (const id of ["'a1", " 'a1", "''a1"]) assert.equal(logic.validateInput({ ...input, id }), null, id);
  const { post, sheet } = load({ rows: [['a1', '2027-01-18 10:00', '[]', '', '', '', '']] });
  assert.deepEqual(post({ action: 'add', record: { ...input, id: "'a1" } }), { ok: false, code: 'BAD_REQUEST' });
  assert.equal(sheet.rows.length, 2);
});
test('壊れた行とIDが重なる再送も追記しない', () => {
  const { post, sheet } = load({ rows: [['a1', '', '', '', '', '', '']] });
  const response = post({ action: 'add', record: input });
  assert.equal(response.ok, true);
  assert.equal(response.data.record.id, 'a1');
  assert.equal(sheet.rows.length, 2);
});
test('不正な記録はBAD_REQUESTで、何も書かない', () => {
  for (const record of [undefined, { ...input, items: [] }]) {
    const { post, events } = load();
    assert.deepEqual(post({ action: 'add', record }), { ok: false, code: 'BAD_REQUEST' });
    assert.deepEqual(events, []);
  }
});
test('ロックが取れなければ書かない', () => {
  const { post, sheet } = load({ lockFails: true });
  assert.deepEqual(post({ action: 'add', record: input }), { ok: false, code: 'SERVER_ERROR' });
  assert.equal(sheet.rows.length, 1);
});
test('書き込みに失敗してもロックを解放し、内容をログに出さない', () => {
  const { post, sheet, events, logs } = load();
  sheet.appendRow = () => { throw new Error('write failed'); };
  assert.equal(post({ action: 'add', record: input }).code, 'SERVER_ERROR');
  assert.equal(events.at(-1), 'release');
  assert.doesNotMatch(logs.join(), /にんじん|aaa\.bbb/);
});
test('listは新しい順で返し、空行や壊れた行があっても落ちない', () => {
  const rows = [
    ['old', '2027-01-17 09:00', '[]', 'ふつう', '', 'ママ', ''],
    ['', '', '', '', '', '', ''],
    ['new', new Date('2027-01-19T00:30:00Z'), '{', '残した', 12, 'パパ', ''],
    ['mid', '2027-01-18 10:00', '[{"food":"かゆ","amount":"1"}]', '', '', '', ''],
  ];
  const { post } = load({ rows });
  const response = post({ action: 'list' });
  assert.equal(response.ok, true);
  assert.equal(response.data.name, 'ママ');
  assert.deepEqual(response.data.plans, []);
  assert.deepEqual(response.data.records.map((r) => r.id), ['new', 'mid', 'old']);
  assert.equal(response.data.records[0].datetime, '2027-01-19T09:30');
  assert.equal(response.data.records[0].memo, '12');
});
test('見出しだけのシートは空で返す', () => assert.deepEqual(load().post({ action: 'list' }).data.records, []));
test('SPREADSHEET_IDの不備は項目名を示し、値をログに出さない', () => {
  for (const value of [null, 'wrong-secret-id']) {
    const { post, logs } = load({ props: { SPREADSHEET_ID: value } });
    assert.deepEqual(post({ action: 'list' }), { ok: false, code: 'SERVER_ERROR' });
    assert.match(logs[0], /スクリプトプロパティ SPREADSHEET_ID/);
    assert.doesNotMatch(logs[0], /wrong-secret-id/);
  }
});
test('シートがなければsetupを促す', () => {
  const { post, logs } = load({ book: fakeBook({}, []) });
  assert.equal(post({ action: 'list' }).code, 'SERVER_ERROR');
  assert.match(logs[0], /setup/);
});

test('setupはシートと見出しを作り、IDを保存する。再実行しても壊さない', () => {
  const book = fakeBook({}, []);
  const { context, created, values } = load({ book, props: { SPREADSHEET_ID: null } });
  context.setup();
  assert.equal(values.SPREADSHEET_ID, 'sheet-id');
  assert.equal(book.timeZone, 'Asia/Tokyo');
  book.sheets['記録'].rows.push(['a1']);
  context.setup();
  assert.equal(created.length, 1);
  // vm内で作られた配列は別のプロトタイプを持つので、写し直して比べる
  const rows = (name) => JSON.parse(JSON.stringify(book.sheets[name].rows));
  assert.deepEqual(rows('記録'), [HEADERS, ['a1']]);
  assert.deepEqual(rows('予定'), [PLAN_HEADERS]);
});

test('区切り', () => assert.deepEqual(logic.splitFoods(' にんじん 、、10倍がゆ、 '), ['にんじん', '10倍がゆ']));
test('区切り: 空欄と数値', () => {
  assert.deepEqual(logic.splitFoods(''), []);
  assert.deepEqual(logic.splitFoods(10), ['10']);
});
test('手書きの予定行', () => {
  assert.equal(logic.rowToPlan([new Date('2027-01-17T15:00:00Z'), 'とうふ', '']).date, '2027-01-18');
  assert.equal(logic.rowToPlan(['2027/1/8', 'とうふ', '']).date, '2027-01-08');
  assert.equal(logic.rowToPlan(['', 'とうふ', '']), null);
});
test('予定行の食材とメモ', () => assert.deepEqual(logic.rowToPlan([' 2027-01-08 ', 'かゆ、とうふ', 3]), { date: '2027-01-08', foods: ['かゆ', 'とうふ'], memo: '3' }));
test('読めない予定行', () => {
  for (const row of [['2027/1/8', '', ''], ['2027/1/8', '、 、', ''], ['あした', 'とうふ', ''], ['2027/2/30', 'とうふ', ''], [46000, 'とうふ', ''], [new Date('x'), 'とうふ', '']]) {
    assert.equal(logic.rowToPlan(row), null, String(row));
  }
});

// 予定シートを持つ本
function bookWithPlans(plans) {
  const book = fakeBook({ 記録: fakeSheet([HEADERS], []) }, []);
  if (plans) book.sheets['予定'] = plans;
  return book;
}
test('listは予定を返し、読めない行は除く', () => {
  const rows = [PLAN_HEADERS, [new Date('2027-01-17T15:00:00Z'), 'にんじん、とうふ', 'やわらかめ'], ['', '', ''], ['2027/1/19', 'かゆ', '']];
  const { post } = load({ book: bookWithPlans(fakeSheet(rows, [])) });
  assert.deepEqual(post({ action: 'list' }).data.plans, [
    { date: '2027-01-18', foods: ['にんじん', 'とうふ'], memo: 'やわらかめ' },
    { date: '2027-01-19', foods: ['かゆ'], memo: '' },
  ]);
});
test('予定シートがない・壊れていても記録は返す', () => {
  const broken = { getLastRow: () => 3, getRange: () => { throw new Error('範囲外 secret-value'); } };
  for (const plans of [null, broken, fakeSheet([], [])]) {
    const { post, logs } = load({ book: bookWithPlans(plans) });
    const response = post({ action: 'list' });
    assert.equal(response.ok, true);
    assert.deepEqual(response.data.plans, []);
    assert.deepEqual(response.data.records, []);
    assert.doesNotMatch(logs.join(), /secret-value/);
  }
});

test('手入力の予定日の表記ゆれ', () => {
  for (const value of ['２０２７／１／１８', '２０２７－０１－１８', '2027年1月18日', '２０２７年１月１８日', '2027/1/18 10:00', '2027-01-18T10:00:00', '2027年1月18日　9:05']) {
    assert.equal(logic.rowToPlan([value, 'とうふ', ''])?.date, '2027-01-18', value);
  }
  for (const value of ['2027年2月30日', '2027/1/18 あさ', '2027年1/18', '1月18日']) {
    assert.equal(logic.rowToPlan([value, 'とうふ', '']), null, value);
  }
});
test('食材やメモが日付セルでも、長い日時の文字列にしない', () => {
  const cell = new Date('2027-01-01T15:00:00Z');
  assert.equal(logic.rowToPlan(['2027/1/18', cell, '']), null);
  assert.equal(logic.rowToPlan(['2027/1/18', 'とうふ', cell]).memo, '2027-01-02');
  assert.equal(logic.rowToPlan(['2027/1/18', 'とうふ', new Date('x')]).memo, '');
});
