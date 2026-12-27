// 画面の状態と操作
import { LIFF_ID, API_URL } from './config.js';
import { callApi, ApiError } from './api.js';
import {
  todayString, checkForm, newForm, toRecord, parseDraft, isSameRecord, describeError,
  describeSaveError, hasInput, isStale, mergeRecords, foodOptions,
} from './lib.js';
import { element, card, button, tabBar, todayView, historyView, plansView, formView, resetCopy } from './views.js';

const DRAFT_KEY = 'recordDraft';
// この場合は画面全体を置き換える
const BLOCKING = ['NOT_REGISTERED', 'AUTH_EXPIRED', 'AUTH_INVALID', 'NO_ID_TOKEN'];

const main = document.getElementById('app');
const nav = document.getElementById('tabs');

const state = {
  view: 'today',
  form: null, // 入力中の記録
  openedDatetime: '', // フォームを開いた時の日時（入力の有無の判定用）
  restored: false,
  records: [],
  plans: [],
  formView: null, // 表示中の入力画面
  loading: true,
  loadError: null,
  blocked: false,
};

let loadCount = 0;
let loadedAt = 0; // 最後に読み込みを始めた時刻
let savedDuringLoad = [];

// 保存領域が使えなくても、入力と保存は続けられるようにする
function readDraft() {
  try {
    return parseDraft(localStorage.getItem(DRAFT_KEY));
  } catch {
    return null;
  }
}

function writeDraft(form) {
  try {
    if (form) localStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    else localStorage.removeItem(DRAFT_KEY);
  } catch (error) {
    console.warn(error);
  }
}

function render() {
  if (state.blocked) return;
  nav.hidden = state.view === 'form';
  if (state.view === 'form') {
    showForm();
    return;
  }
  nav.replaceChildren(...tabBar(state.view, select));

  const nodes = [];
  if (state.loading) nodes.push(card(element('p', '読み込み中…')));
  if (state.loadError) {
    const target = state.view === 'plans' ? '予定' : '記録';
    nodes.push(card(element('p', `${target}の読み込みに失敗しました。`), button('再読み込み', load, 'secondary wide')));
  }
  // 読み込みに失敗して何もないときは「ありません」を出さない
  const options = { plans: state.plans, loading: state.loading || Boolean(state.loadError), onAdd: openForm };
  const today = todayString(new Date());
  if (state.view === 'today') nodes.push(...todayView(today, state.records, options));
  else if (state.view === 'history') nodes.push(...historyView(state.records, options));
  else nodes.push(...plansView(today, state.plans, options));
  main.replaceChildren(...nodes);
}

function select(view) {
  state.view = view;
  resetCopy();
  render();
  window.scrollTo(0, 0);
}

function openForm() {
  state.form = newForm(crypto.randomUUID(), new Date());
  state.openedDatetime = state.form.datetime;
  state.restored = false;
  select('form');
}

function closeForm() {
  state.form = null;
  state.formView = null;
  writeDraft(null);
  select('today');
}

function showForm() {
  const form = state.form;
  const view = formView(form, {
    notice: state.restored ? '前回の入力を復元しました' : '',
    options: currentFoodOptions(),
    // 入力があるときだけ下書きにする。閉じたあとに届くイベントは無視する
    onChange: () => {
      if (state.form === form) writeDraft(hasInput(form, state.openedDatetime) ? form : null);
    },
    onCancel: () => {
      if (!hasInput(form, state.openedDatetime) || window.confirm('入力内容を破棄しますか？')) closeForm();
    },
    onSave: () => save(form, view),
    onSaveAsNew: () => {
      form.id = crypto.randomUUID();
      writeDraft(form);
      showForm();
      main.querySelector('button[type="submit"]').click();
    },
    onDiscard: closeForm,
  });
  state.formView = view;
  main.replaceChildren(view.node);
}

function currentFoodOptions() {
  return foodOptions(state.plans, todayString(new Date()));
}

async function save(form, view) {
  const record = toRecord(form);
  const problem = checkForm(record);
  view.showError(problem ?? '');
  if (problem) return;

  view.setSaving(true);
  try {
    const { record: saved } = await callApi('add', { record });
    state.records = [saved, ...state.records.filter((r) => r.id !== saved.id)];
    savedDuringLoad.push(saved);
    // 前回の送信が届いていた場合、サーバーは保存済みの内容を返す。入力は消さずに選んでもらう
    if (isSameRecord(record, saved)) {
      closeForm();
    } else {
      view.setSaving(false);
      view.showConflict();
    }
  } catch (error) {
    // フォームと下書きは残す
    view.setSaving(false);
    const code = error instanceof ApiError ? error.code : undefined;
    view.showError(describeSaveError(code));
    // 届いていたかもしれないので、一覧を読み直す
    if (code === undefined || code === 'SERVER_ERROR') load();
  }
}

function showBlocked(error) {
  state.blocked = true;
  nav.hidden = true;
  const nodes = error.code === 'NOT_REGISTERED'
    ? [
      element('h2', '登録してください'),
      element('p', 'あなたのユーザーIDはまだ登録されていません。次のIDを登録してください。'),
      element('p', error.userId, 'user-id'),
    ]
    : [element('p', describeError(error.code))];
  main.replaceChildren(card(...nodes));
}

async function load() {
  const count = ++loadCount;
  loadedAt = Date.now();
  savedDuringLoad = [];
  state.loading = true;
  state.loadError = null;
  if (state.view !== 'form') render();
  try {
    const { records, plans } = await callApi('list');
    if (count !== loadCount) return; // あとから始めた読み込みに任せる
    state.records = mergeRecords(records, savedDuringLoad);
    state.plans = plans ?? [];
    // 入力中なら、食材の選択肢だけを差し替える
    state.formView?.setFoodOptions(currentFoodOptions());
  } catch (error) {
    if (count !== loadCount) return;
    if (error instanceof ApiError && BLOCKING.includes(error.code)) {
      showBlocked(error);
      return;
    }
    state.loadError = error;
  }
  state.loading = false;
  // 入力中は描き直さない（フォーカスとキーボードを保つ）
  if (state.view !== 'form') render();
}

function start() {
  if (!LIFF_ID || !API_URL) {
    main.replaceChildren(card(
      element('h2', '未設定'),
      element('p', 'LIFF ID と API の URL が設定されていません（js/config.js）。'),
    ));
    return;
  }
  // 下書きがあれば入力画面から始める
  state.form = readDraft();
  if (state.form) {
    state.view = 'form';
    state.openedDatetime = state.form.datetime;
    state.restored = true;
  }
  render();
  load();
  // 戻ってきたときに、相手の記録と今日の日付を更新する
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || state.view === 'form') return;
    if (isStale(loadedAt, Date.now())) load();
    else render();
  });
}

start();
