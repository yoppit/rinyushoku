// APIの入口（Google Apps Script）
// スクリプトプロパティ: CHANNEL_ID, ALLOWED_USERS, SPREADSHEET_ID

const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';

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
  const props = PropertiesService.getScriptProperties();
  const channelId = props.getProperty('CHANNEL_ID');
  if (!channelId) throw new Error('CHANNEL_ID が未設定です');
  const allowedUsers = JSON.parse(props.getProperty('ALLOWED_USERS') || '{}');

  const response = UrlFetchApp.fetch(VERIFY_URL, {
    method: 'post',
    payload: { id_token: idToken, client_id: channelId },
    muteHttpExceptions: true,
  });
  return judgeAuth(response.getResponseCode(), JSON.parse(response.getContentText()), allowedUsers);
}

function toJson(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

// 初回の権限承認用。エディタから一度実行する
function authorize() {
  UrlFetchApp.fetch(VERIFY_URL, { muteHttpExceptions: true });
}
