import test from 'node:test';
import assert from 'node:assert/strict';
import logic from '../gas/logic.js';
import { todayString, formatDay, groupByDay, checkForm, newForm, toRecord, parseDraft, isSameRecord, describeError, describeSaveError, hasInput, isStale, mergeRecords, foodOptions, upcomingPlans, isManualFood, copyText, copyAllText } from '../docs/js/lib.js';

test('朝9時前でも当日', () => assert.equal(todayString(new Date(2027, 0, 18, 0, 30)), '2027-01-18'));
test('日付表示', () => assert.equal(formatDay('2027-01-18'), '1月18日（月）'));
test('新しい順', () => assert.deepEqual(groupByDay([{ datetime: '2027-01-17T08:00' }, { datetime: '2027-01-18T08:00' }, { datetime: '2027-01-18T12:00' }]).map(g => [g.date, g.records.length, g.records[0].datetime.slice(11)]), [['2027-01-18', 2, '12:00'], ['2027-01-17', 1, '08:00']]));
test('入力チェック', () => {
  assert.equal(checkForm({ datetime: '2027-01-18T10:00', items: [{ food: 'かぼちゃ', amount: '' }], reaction: 'ふつう', memo: '' }), null);
  assert.match(checkForm({ datetime: '2027-01-18T10:00', items: [], reaction: 'ふつう', memo: '' }), /食材/);
});

const item = { food: 'かゆ', amount: '' };
const form = { id: 'a1', datetime: '2027-01-18T10:00', items: [item], reaction: 'ふつう', memo: '' };

test('入力チェックの条件はサーバーと同じ', () => {
  const cases = [
    form,
    { ...form, datetime: '' }, { ...form, datetime: '2027-01-18T10:00:00' }, { ...form, datetime: '2027-02-30T10:00' }, { ...form, datetime: '2027-01-18T24:00' },
    { ...form, reaction: '' }, { ...form, items: [] }, { ...form, items: [{ food: '', amount: '' }] }, { ...form, items: [item, { food: ' ', amount: '' }] },
    { ...form, items: [{ food: ' ', amount: '1' }] }, { ...form, items: Array(20).fill(item) }, { ...form, items: Array(21).fill(item) },
    { ...form, items: [{ food: ` ${'a'.repeat(50)} `, amount: 'a'.repeat(30) }] }, { ...form, items: [{ food: 'a'.repeat(51), amount: '' }] },
    { ...form, items: [{ food: 'a', amount: 'a'.repeat(31) }] }, { ...form, memo: `${'a'.repeat(500)}\n` }, { ...form, memo: 'a'.repeat(501) },
  ];
  for (const value of cases) {
    assert.equal(checkForm(value) === null, logic.validateInput(value) !== null, JSON.stringify(value).slice(0, 100));
  }
});
test('新しいフォームは現在日時、様子は未選択', () => assert.deepEqual(newForm('id1', new Date(2027, 0, 8, 9, 5, 59)),
  { id: 'id1', datetime: '2027-01-08T09:05', items: [{ food: '', amount: '' }], reaction: '', memo: '' }));
test('送信内容は秒と空の行を除き、amountとmemoは文字列', () => {
  const record = toRecord({ ...form, datetime: '2027-01-18T10:00:30', items: [{ food: ' かゆ ', amount: '' }, { food: '', amount: '' }], memo: ' x ' });
  assert.deepEqual(record, { id: 'a1', datetime: '2027-01-18T10:00', items: [{ food: 'かゆ', amount: '' }], reaction: 'ふつう', memo: 'x' });
  assert.notEqual(logic.validateInput(record), null);
});
test('下書きはIDを保ったまま復元する', () => assert.deepEqual(parseDraft(JSON.stringify(form)), form));
test('壊れた下書きは使わない', () => {
  for (const json of [null, '', '{', 'null', '1', '[]', JSON.stringify({ ...form, id: '' }), JSON.stringify({ ...form, items: 'x' }),
    JSON.stringify({ ...form, items: [null] }), JSON.stringify({ ...form, memo: 1 }), JSON.stringify({ ...form, items: [{ food: 'a' }] })]) {
    assert.equal(parseDraft(json), null, String(json));
  }
});
test('行のない下書きには空の行を足す', () => assert.deepEqual(parseDraft(JSON.stringify({ ...form, items: [] })).items, [{ food: '', amount: '' }]));
test('保存済みの内容との違いを見分ける', () => {
  assert.equal(isSameRecord(form, { ...form, author: 'ママ' }), true);
  assert.equal(isSameRecord(form, { ...form, memo: '前の内容' }), false);
  assert.equal(isSameRecord(form, { ...form, items: [{ food: 'かゆ', amount: '1' }] }), false);
});
test('IDトークンが取れないときは専用の文言', () => {
  assert.match(describeError('NO_ID_TOKEN'), /IDトークン/);
  assert.notEqual(describeError('NO_ID_TOKEN'), describeError(undefined));
  assert.match(describeError('AUTH_EXPIRED'), /開き直して/);
});

test('何も入力していないフォームは下書きにしない', () => {
  const opened = newForm('id1', new Date(2027, 0, 8, 9, 5));
  assert.equal(hasInput(opened, opened.datetime), false);
  assert.equal(hasInput({ ...opened, items: [{ food: ' ', amount: '' }, { food: '', amount: '' }], memo: '\n' }, opened.datetime), false);
  for (const changed of [{ datetime: '2027-01-08T08:00' }, { reaction: 'ふつう' }, { memo: 'a' }, { items: [{ food: 'かゆ', amount: '' }] }, { items: [{ food: '', amount: '1' }] }]) {
    assert.equal(hasInput({ ...opened, ...changed }, opened.datetime), true, JSON.stringify(changed));
  }
});
test('保存の通信失敗は、失敗と断定しない', () => {
  for (const code of ['SERVER_ERROR', undefined]) {
    assert.equal(describeSaveError(code), '保存できたか確認できませんでした。もう一度「保存」を押しても二重には保存されません。');
  }
  assert.match(describeSaveError('AUTH_EXPIRED'), /^保存できませんでした。.*開き直して.*この端末に残っています。$/);
});
test('前の読み込みから1分を超えたら読み直す', () => {
  assert.equal(isStale(1000, 61000), false);
  assert.equal(isStale(1000, 61001), true);
});
test('一覧はサーバーの内容に置き換え、読み込み中に保存した分だけ足す', () => {
  const server = [{ id: 'a', memo: '新' }];
  assert.deepEqual(mergeRecords(server, []), server);
  assert.deepEqual(mergeRecords(server, [{ id: 'b' }, { id: 'a', memo: '旧' }]), [{ id: 'b' }, { id: 'a', memo: '新' }]);
});

const plans = [{ date: '2027-01-17', foods: ['かぼちゃ', 'にんじん'] }, { date: '2027-01-19', foods: ['とうふ'] }, { date: '2027-01-18', foods: ['にんじん'] }];
test('選択肢は重複なし', () => assert.deepEqual(foodOptions(plans, '2027-01-18'), { today: ['にんじん'], others: ['かぼちゃ', 'とうふ'] }));
test('予定がなければ選択肢は空', () => assert.deepEqual(foodOptions([], '2027-01-18'), { today: [], others: [] }));
test('今日以降を日付順', () => assert.deepEqual(upcomingPlans(plans, '2027-01-18').map(p => p.date), ['2027-01-18', '2027-01-19']));
test('手入力にするかの判定', () => {
  const options = { today: ['にんじん'], others: ['とうふ'] };
  assert.equal(isManualFood('', options, false), false);
  assert.equal(isManualFood(' とうふ ', options, false), false);
  assert.equal(isManualFood('バナナ', options, false), true);
  // 入力中の欄は隠さない
  assert.equal(isManualFood('とうふ', options, true), true);
  assert.equal(isManualFood('', options, true), true);
});
test('50文字を超える食材は選択肢に出さない', () => {
  const ok = 'あ'.repeat(50);
  const long = 'い'.repeat(51);
  const list = [{ date: '2027-01-18', foods: [long, ok] }, { date: '2027-01-19', foods: [long] }];
  assert.deepEqual(foodOptions(list, '2027-01-18'), { today: [ok], others: [] });
  // 予定の表示には残す
  assert.deepEqual(upcomingPlans(list, '2027-01-18')[0].foods, [long, ok]);
});

const copied = { datetime: '2027-01-18T10:00', author: 'ママ', items: [{ food: '10倍がゆ', amount: '小さじ3' }, { food: 'にんじん', amount: '小さじ1' }], reaction: 'よく食べた', memo: '食後の様子は変わりなし。' };
const copiedText = '1月18日（月）10:00 記録: ママ\n10倍がゆ 小さじ3・にんじん 小さじ1\n様子: よく食べた\nメモ: 食後の様子は変わりなし。';
test('コピーの形式', () => assert.equal(copyText(copied), copiedText));
test('量とメモが空のコピー', () => assert.equal(copyText({ ...copied, items: [{ food: 'とうふ', amount: '' }], memo: '' }), '1月18日（月）10:00 記録: ママ\nとうふ\n様子: よく食べた'));
test('すべてコピー', () => assert.equal(copyAllText([copied, copied]), `${copiedText}\n\n${copiedText}`));

test('手入力の欠けた行は空行や見出しだけの行を作らない', () => {
  const bare = { ...copied, author: '', items: [], reaction: '', memo: ' \n ' };
  assert.equal(copyText(bare), '1月18日（月）10:00');
  assert.equal(copyText({ ...bare, items: [{ food: '', amount: '1' }, { food: 'とうふ', amount: '' }] }), '1月18日（月）10:00\nとうふ');
});
test('メモ内の空行はコピーでは詰める', () => assert.equal(copyText({ ...copied, memo: '\n1行目\n\n \r\n2行目\n' }), `${copiedText.split('\nメモ')[0]}\nメモ: 1行目\n2行目`));
