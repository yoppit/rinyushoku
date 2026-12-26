// 画面の表示
import { LIFF_ID, API_URL } from './config.js';
import { callApi, ApiError } from './api.js';

const main = document.getElementById('app');

// 文字列はすべて textContent で入れる（HTMLとして解釈させない）
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showCard(...nodes) {
  const card = element('section', '', 'card');
  card.append(...nodes);
  main.replaceChildren(card);
}

function showError(error) {
  const code = error instanceof ApiError ? error.code : undefined;
  if (code === 'NOT_REGISTERED') {
    showCard(
      element('h2', '登録してください'),
      element('p', 'あなたのユーザーIDはまだ登録されていません。次のIDを登録してください。'),
      element('p', error.userId, 'user-id'),
    );
  } else if (code === 'AUTH_EXPIRED') {
    showCard(element('p', 'ログインの有効期限が切れました。LINEで開き直してください。'));
  } else if (code === 'AUTH_INVALID') {
    showCard(element('p', 'ログインを確認できませんでした。LINEで開き直してください。'));
  } else {
    showCard(element('p', '読み込みに失敗しました。時間をおいて開き直してください。'));
  }
}

async function start() {
  if (!LIFF_ID || !API_URL) {
    showCard(
      element('h2', '未設定'),
      element('p', 'LIFF ID と API の URL が設定されていません（js/config.js）。'),
    );
    return;
  }
  try {
    const { name } = await callApi('me');
    showCard(element('p', `${name}さん、こんにちは`));
  } catch (error) {
    showError(error);
  }
}

start();
