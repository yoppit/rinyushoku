// LIFFの初期化とAPI呼び出し。
// Nodeのテストから読めるよう、読み込み時には window や liff に触れない
import { LIFF_ID, API_URL } from './config.js';

const RETRY_KEY = 'authRetried';
// 応答がないまま画面が止まらないようにする
const TIMEOUT_MS = 30000;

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
// 回復（再読み込み）を始めたら、同時に呼んだ側もこれを共有して待つ
let recovery;

async function initLiff() {
  // 失敗したら次の呼び出しでやり直せるようにする
  initPromise ??= liff.init({ liffId: LIFF_ID }).catch((error) => {
    initPromise = undefined;
    throw error;
  });
  await initPromise;
  if (!liff.isLoggedIn() && !liff.isInClient()) {
    liff.login();
    await waitForNavigation();
  }
}

function recoverAuth() {
  if (recovery) return recovery;
  const step = nextAuthStep(liff.isInClient(), sessionStorage.getItem(RETRY_KEY) !== null);
  if (step === 'giveUp') throw new ApiError('AUTH_EXPIRED');
  sessionStorage.setItem(RETRY_KEY, '1');
  if (step === 'reload') {
    location.reload();
  } else {
    liff.logout();
    liff.login();
  }
  recovery = waitForNavigation();
  return recovery;
}

export async function callApi(action, extra = {}) {
  await initLiff();
  const idToken = liff.getIDToken();
  if (!idToken) throw new ApiError('NO_ID_TOKEN');
  let result;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // ヘッダーを付けず文字列で送り、プリフライトを避ける。送るのは生のIDトークンだけ
    const response = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ ...extra, action, idToken }),
      signal: controller.signal,
    });
    result = await response.json();
  } catch {
    throw new ApiError('SERVER_ERROR');
  } finally {
    clearTimeout(timer);
  }
  if (!result.ok && result.code === 'AUTH_EXPIRED') return recoverAuth();
  // 期限切れ以外の応答が来たら印を消す。回復中は、再読み込みの繰り返しを防ぐため残す
  if (!recovery) sessionStorage.removeItem(RETRY_KEY);
  if (result.ok) return result.data;
  throw new ApiError(result.code, result.userId);
}
