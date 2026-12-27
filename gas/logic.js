// GASとNodeの両方で読む純粋な処理

// LINEのトークン検証結果から、利用を許可するかを判定する
function judgeAuth(status, body, allowedUsers) {
  if (status !== 200) {
    const expired = /expired/i.test(body.error_description || '');
    return { ok: false, code: expired ? 'AUTH_EXPIRED' : 'AUTH_INVALID' };
  }
  const sub = body.sub;
  if (!sub) return { ok: false, code: 'AUTH_INVALID' };
  // 継承プロパティ（toStringなど）は許可しない
  if (!Object.prototype.hasOwnProperty.call(allowedUsers, sub)) {
    return { ok: false, code: 'NOT_REGISTERED', userId: sub };
  }
  return { ok: true, name: allowedUsers[sub] };
}

// IDトークンがJWTの形（base64urlの3部分）で、長すぎないか
function isJwtShaped(token) {
  return token.length <= 4096 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

const REACTIONS = ['よく食べた', 'ふつう', '残した'];

// 画面から届いた入力を整える。不正なら null
function validateInput(input) {
  if (!input || typeof input !== 'object') return null;
  const id = cleanText(input.id, 100);
  const memo = cleanText(input.memo, 500);
  const datetime = input.datetime;
  // 先頭の ' は、シートに残った ' と区別できないので受け付けない
  if (!id || id.startsWith("'") || memo === null || !isDatetime(datetime)) return null;
  if (REACTIONS.indexOf(input.reaction) === -1 || !Array.isArray(input.items)) return null;

  const items = [];
  for (const item of input.items) {
    if (!item || typeof item !== 'object') return null;
    const food = cleanText(item.food, 50);
    const amount = cleanText(item.amount, 30);
    if (food === null || amount === null) return null;
    if (!food && !amount) continue;
    if (!food) return null;
    items.push({ food, amount });
  }
  if (items.length < 1 || items.length > 20) return null;
  return { id, datetime, items, reaction: input.reaction, memo };
}

// 前後の空白を除いた文字列。文字列でないか長すぎれば null
function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length <= max ? text : null;
}

// "YYYY-MM-DDTHH:mm" で、実在する日時か
function isDatetime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const date = new Date(value + 'Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value;
}

// シートに数式として解釈させない
// 注意: 記録シートの列は「書式なしテキスト」にしない（先頭の ' が値に残る）
function asText(s) {
  return "'" + s;
}

// 列: ID、日時、食材と量(JSON)、様子、メモ、記録者、作成日時
function recordToRow(input, author, createdAt) {
  return [
    input.id,
    input.datetime.replace('T', ' '),
    JSON.stringify(input.items),
    input.reaction,
    input.memo,
    author,
    createdAt,
  ].map(asText);
}

// シートは手で編集されうる。IDか日時が読めない行は null
function rowToRecord(row) {
  const id = bareId(row[0]);
  const datetime = toDatetime(stripQuote(row[1]));
  if (!id || !datetime) return null;
  return {
    id,
    datetime,
    items: parseItems(stripQuote(row[2])),
    reaction: String(row[3]),
    memo: String(row[4]),
    author: String(row[5]),
  };
}

// 「、」区切りの食材。前後の空白を除き、空の要素は無視する
function splitFoods(cell) {
  // 日付セルは食材ではないので使わない
  if (isDateCell(cell)) return [];
  return String(cell).split('、').map((food) => food.trim()).filter(Boolean);
}

// 予定シートは手で入力する。列: 予定日、食材、メモ。日付か食材が読めない行は null
function rowToPlan(row) {
  const date = toDate(row[0]);
  const foods = splitFoods(row[1]);
  if (!date || !foods.length) return null;
  return { date, foods, memo: cellText(row[2]) };
}

function isDateCell(value) {
  return Object.prototype.toString.call(value) === '[object Date]';
}

// 日付セルは日本時間の "YYYY-MM-DD" にする
function cellText(value) {
  return isDateCell(value) ? toDate(value) || '' : String(value);
}

// 日付セル（Date）か文字列を "YYYY-MM-DD" にする。読めなければ null
// 手入力は全角、「年月日」、後ろの時刻も受け付ける
function toDate(value) {
  if (isDateCell(value)) {
    return isNaN(value.getTime()) ? null : formatJst(value).slice(0, 10);
  }
  const text = String(value).normalize('NFKC').trim();
  const match = /^(\d{4})(?:([-/])(\d{1,2})[-/](\d{1,2})|年(\d{1,2})月(\d{1,2})日)(?:[ T]+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(text);
  if (!match) return null;
  const parts = [match[1], match[3] || match[5], match[4] || match[6]];
  const date = parts.map((part) => part.padStart(2, '0')).join('-');
  return isDatetime(`${date}T00:00`) ? date : null;
}

// 日付セル（Date）か文字列を "YYYY-MM-DDTHH:mm" にする。読めなければ null
function toDatetime(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return isNaN(value.getTime()) ? null : formatJst(value).replace(' ', 'T');
  }
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value).trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map((part) => part.padStart(2, '0'));
  const datetime = `${year}-${month}-${day}T${hour}:${minute}`;
  return isDatetime(datetime) ? datetime : null;
}

// 日本時間の "YYYY-MM-DD HH:mm"（夏時間はないので固定で+9時間）
function formatJst(date) {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

// 食材と量のJSON。壊れていれば空
function parseItems(json) {
  let items;
  try {
    items = JSON.parse(json);
  } catch (error) {
    return [];
  }
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && typeof item.food === 'string')
    .map((item) => ({ food: item.food, amount: String(item.amount ?? '') }));
}

// 値に残った先頭の ' を1つだけ除く。機械が生成する値（ID、日時、食材と量）にだけ使う
// 文字列でない値（日付セルなど）はそのまま返す
function stripQuote(value) {
  return typeof value === 'string' ? value.replace(/^'/, '') : value;
}

// 比較用のID
function bareId(value) {
  return stripQuote(String(value).trim());
}

function isDuplicate(ids, id) {
  return ids.map(bareId).indexOf(bareId(id)) !== -1;
}

if (typeof module !== 'undefined') {
  module.exports = { judgeAuth, isJwtShaped, validateInput, asText, recordToRow, rowToRecord, formatJst, bareId, isDuplicate, splitFoods, rowToPlan };
}
