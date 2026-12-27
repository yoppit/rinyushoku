// APIの入口（Google Apps Script）
// スクリプトプロパティ: CHANNEL_ID, ALLOWED_USERS, SPREADSHEET_ID

const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';
const RECORD_SHEET = '記録';
const PLAN_SHEET = '予定';
const SHEET_HEADERS = {
  記録: ['ID', '日時', '食材と量(JSON)', '様子', 'メモ', '記録者', '作成日時'],
  予定: ['予定日', '食材', 'メモ'],
};

function doPost(e) {
  try {
    return toJson(handle(e));
  } catch (error) {
    // 詳細は利用者に返さない。トークンはログに出さない
    console.error(error && error.stack ? error.stack : String(error));
    return toJson({ ok: false, code: 'SERVER_ERROR' });
  }
}

function handle(e) {
  const request = parseRequest(e);
  if (!request) return { ok: false, code: 'BAD_REQUEST' };

  // 毎回トークンを検証し、許可された人だけ処理する
  const auth = verify(request.idToken);
  if (!auth.ok) return auth;

  if (request.action === 'me') return { ok: true, data: { name: auth.name } };
  if (request.action === 'list') return listRecords(auth.name);
  if (request.action === 'add') return addRecord(request.record, auth.name);
  return { ok: false, code: 'BAD_REQUEST' };
}

// 本文がJSONでない、またはトークンがない場合は null
function parseRequest(e) {
  try {
    const request = JSON.parse(e.postData.contents);
    return request && typeof request.idToken === 'string' && request.idToken ? request : null;
  } catch (error) {
    // 例外の内容には本文（トークン）が含まれうるので記録しない
    return null;
  }
}

function verify(idToken) {
  // URLは公開されているので、形が違うものはLINEに問い合わせない（UrlFetchの割り当てを守る）
  if (!isJwtShaped(idToken)) return { ok: false, code: 'AUTH_INVALID' };
  const channelId = requireProperty('CHANNEL_ID');
  const allowedUsers = readAllowedUsers();

  const response = UrlFetchApp.fetch(VERIFY_URL, {
    method: 'post',
    payload: { id_token: idToken, client_id: channelId },
    muteHttpExceptions: true,
  });
  return judgeAuth(response.getResponseCode(), JSON.parse(response.getContentText()), allowedUsers);
}

// エラーには項目名だけを含め、値は含めない
function requireProperty(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) throw new Error(`スクリプトプロパティ ${name} が未設定です`);
  return value;
}

// 未設定なら誰も許可しない
function readAllowedUsers() {
  const value = PropertiesService.getScriptProperties().getProperty('ALLOWED_USERS') || '{}';
  let users = null;
  try {
    users = JSON.parse(value);
  } catch (error) {
    // 例外の内容には値が含まれるので使わない
  }
  if (!users || typeof users !== 'object' || Array.isArray(users)) {
    throw new Error('スクリプトプロパティ ALLOWED_USERS が {"ユーザーID":"呼び名"} の形のJSONではありません');
  }
  return users;
}

function openSpreadsheet(id) {
  try {
    return SpreadsheetApp.openById(id);
  } catch (error) {
    // 例外の内容にはIDが含まれうるので使わない
    throw new Error('スクリプトプロパティ SPREADSHEET_ID のスプレッドシートを開けません');
  }
}

function openBook() {
  return openSpreadsheet(requireProperty('SPREADSHEET_ID'));
}

function recordSheet(book = openBook()) {
  const sheet = book.getSheetByName(RECORD_SHEET);
  if (!sheet) throw new Error(`${RECORD_SHEET} シートがありません。setup を実行してください`);
  return sheet;
}

// 見出しを除いた全行
function readRows(sheet, name = RECORD_SHEET) {
  const last = sheet.getLastRow();
  return last < 2 ? [] : sheet.getRange(2, 1, last - 1, SHEET_HEADERS[name].length).getValues();
}

// 予定は手で編集されるので、シートがない・読めない場合も記録の表示は止めない
function readPlans(book) {
  try {
    const sheet = book.getSheetByName(PLAN_SHEET);
    return sheet ? readRows(sheet, PLAN_SHEET).map(rowToPlan).filter(Boolean) : [];
  } catch (error) {
    // 例外の内容にはシートの値が含まれうるので記録しない
    console.error(`${PLAN_SHEET} シートを読めません`);
    return [];
  }
}

// 日時の新しい順。同じ日時は後から追記した行を先にする
function listRecords(name) {
  const book = openBook();
  const records = readRows(recordSheet(book))
    .reverse()
    .map(rowToRecord)
    .filter(Boolean)
    .sort((a, b) => b.datetime.localeCompare(a.datetime));
  return { ok: true, data: { name, records, plans: readPlans(book) } };
}

function addRecord(rawInput, author) {
  const input = validateInput(rawInput);
  if (!input) return { ok: false, code: 'BAD_REQUEST' };
  const sheet = recordSheet();
  const record = { ...input, author };

  // 重複確認と追記の間に、別の保存が割り込まないようにする
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const rows = readRows(sheet);
    const found = rows.find((row) => isDuplicate([row[0]], input.id));
    if (found) {
      // 再送は成功扱いにして、保存済みの内容を返す
      const saved = rowToRecord(found);
      return { ok: true, data: { record: saved || record } };
    }
    sheet.appendRow(recordToRow(input, author, formatJst(new Date())));
    // ロックを解放する前に書き込みを確定させる
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, data: { record } };
}

function toJson(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

// 初回の権限承認用。エディタから一度実行する
function authorize() {
  UrlFetchApp.fetch(VERIFY_URL, { muteHttpExceptions: true });
}

// スプレッドシートの準備。エディタから実行する（何度実行してもデータは消さない）
// 記録シートの列の表示形式は「書式なしテキスト」にしないこと
function setup() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPREADSHEET_ID');
  const book = id ? openSpreadsheet(id) : SpreadsheetApp.create('離乳食ノート');
  if (!id) props.setProperty('SPREADSHEET_ID', book.getId());
  book.setSpreadsheetTimeZone('Asia/Tokyo');
  for (const name of Object.keys(SHEET_HEADERS)) {
    const sheet = book.getSheetByName(name) || book.insertSheet(name);
    if (sheet.getLastRow() === 0) sheet.appendRow(SHEET_HEADERS[name]);
  }
}
