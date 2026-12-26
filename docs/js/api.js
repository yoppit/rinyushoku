// LIFFの初期化とAPI呼び出し。
// Nodeのテストから読めるよう、読み込み時には window や liff に触れない
import { LIFF_ID, API_URL } from './config.js';

const RETRY_KEY = 'authRetried';

export class ApiError extends Error {
  constructor(code, userId) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.userId = userId;
  }
}

// IDトークン期限切れからの回復手順。自動で試すのは1回だけ
export function nextAuthStep(isInClient, alreadyRetried) {
  if (alreadyRetried) return 'giveUp';
  // LINE内ブラウザでは liff.login() が使えないので再読み込みする
  return isInClient ? 'reload' : 'relogin';
}

// ページ移動を待つあいだ、呼び出し元を先に進めない
const waitForNavigation = () => new Promise(() => {});

let initPromise;

async function initLiff() {
  initPromise ??= liff.init({ liffId: LIFF_ID });
  await initPromise;
  if (!liff.isLoggedIn() && !liff.isInClient()) {
    liff.login();
    await waitForNavigation();
  }
}

function recoverAuth() {
  const step = nextAuthStep(liff.isInClient(), sessionStorage.getItem(RETRY_KEY) !== null);
  if (step === 'giveUp') throw new ApiError('AUTH_EXPIRED');
  sessionStorage.setItem(RETRY_KEY, '1');
  if (step === 'reload') {
    location.reload();
  } else {
    liff.logout();
    liff.login();
  }
  return waitForNavigation();
}

export async function callApi(action, extra = {}) {
  await initLiff();
  let result;
  try {
    // ヘッダーを付けず文字列で送り、プリフライトを避ける。送るのは生のIDトークンだけ
    const response = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ ...extra, action, idToken: liff.getIDToken() }),
    });
    result = await response.json();
  } catch {
    throw new ApiError('SERVER_ERROR');
  }
  if (result.ok) {
    sessionStorage.removeItem(RETRY_KEY);
    return result.data;
  }
  if (result.code === 'AUTH_EXPIRED') return recoverAuth();
  throw new ApiError(result.code, result.userId);
}
