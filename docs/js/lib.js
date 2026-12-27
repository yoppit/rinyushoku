// 画面に依存しない純粋な処理

export const REACTIONS = ['よく食べた', 'ふつう', '残した'];
export const MAX_ITEMS = 20;

const pad = (n) => String(n).padStart(2, '0');

// 端末の現地時刻の日付（toISOString は使わない。朝9時前に前日になるため）
export function todayString(now) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function formatDay(date) {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = '日月火水木金土'[new Date(year, month - 1, day).getDay()];
  return `${month}月${day}日（${weekday}）`;
}

// 日も時刻も新しい順。同じ時刻は元の順を保つ
export function groupByDay(records) {
  const groups = [];
  for (const record of [...records].sort((a, b) => b.datetime.localeCompare(a.datetime))) {
    const date = record.datetime.slice(0, 10);
    if (groups.at(-1)?.date !== date) groups.push({ date, records: [] });
    groups.at(-1).records.push(record);
  }
  return groups;
}

// 記録の食材と量を1行にする
export function formatItems(items) {
  return items.filter(({ food }) => food).map(({ food, amount }) => (amount ? `${food} ${amount}` : food)).join('・');
}

// 手入力の行は欠けがあるので、空の項目は行ごと省く（空行は記録の区切りに使う）
export function copyText({ datetime, author, items, reaction, memo }) {
  const when = `${formatDay(datetime.slice(0, 10))}${datetime.slice(11, 16)}`;
  const lines = [author ? `${when} 記録: ${author}` : when];
  const foods = formatItems(items);
  if (foods) lines.push(foods);
  if (reaction) lines.push(`様子: ${reaction}`);
  const note = memo.trim().replace(/\n\s*\n/g, '\n');
  if (note) lines.push(`メモ: ${note}`);
  return lines.join('\n');
}

export function copyAllText(records) {
  return records.map(copyText).join('\n\n');
}

// "YYYY-MM-DDTHH:mm" で、実在する日時か
function isDatetime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const date = new Date(`${value}Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value;
}

// エラー文を返す。問題なければ null。条件は gas/logic.js の validateInput と同じ
export function checkForm(form) {
  if (!isDatetime(form.datetime)) return '日時を入力してください。';
  let count = 0;
  for (const item of form.items) {
    const food = item.food.trim();
    const amount = item.amount.trim();
    if (food.length > 50) return '食材は50文字以内にしてください。';
    if (amount.length > 30) return '量は30文字以内にしてください。';
    if (!food && amount) return '量を入力した行は、食材も入力してください。';
    if (food) count += 1;
  }
  if (count === 0) return '食材を入力してください。';
  if (count > MAX_ITEMS) return `食材は${MAX_ITEMS}件までです。`;
  if (!REACTIONS.includes(form.reaction)) return '食べた様子を選んでください。';
  if (form.memo.trim().length > 500) return '体調・メモは500文字以内にしてください。';
  return null;
}

const emptyItem = () => ({ food: '', amount: '' });

// IDはフォームを開いた時に決め、再送しても二重に保存されないようにする
export function newForm(id, now) {
  const datetime = `${todayString(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return { id, datetime, items: [emptyItem()], reaction: '', memo: '' };
}

// 送信する形にする（秒と空の行を除き、前後の空白を除く）
export function toRecord(form) {
  return {
    id: form.id,
    datetime: form.datetime.slice(0, 16),
    items: form.items
      .map(({ food, amount }) => ({ food: food.trim(), amount: amount.trim() }))
      .filter(({ food, amount }) => food || amount),
    reaction: form.reaction,
    memo: form.memo.trim(),
  };
}

// 端末に保存した下書きを読む。なければ、または壊れていれば null
export function parseDraft(json) {
  let draft;
  try {
    draft = JSON.parse(json);
  } catch {
    return null;
  }
  const isText = (value) => typeof value === 'string';
  if (!draft || !isText(draft.id) || !draft.id || !isText(draft.datetime) || !isText(draft.reaction) || !isText(draft.memo)) return null;
  if (!Array.isArray(draft.items) || !draft.items.every((item) => item && isText(item.food) && isText(item.amount))) return null;
  const { id, datetime, items, reaction, memo } = draft;
  return { id, datetime, items: items.length ? items : [emptyItem()], reaction, memo };
}

// 送った内容とサーバーに保存されている内容が同じか
export function isSameRecord(sent, saved) {
  const content = (r) => JSON.stringify([r.datetime, r.items.map((i) => [i.food, i.amount]), r.reaction, r.memo]);
  return content(sent) === content(saved);
}

const ERROR_TEXT = {
  NO_ID_TOKEN: 'ログイン情報（IDトークン）を取得できませんでした。LINEで開き直してください。',
  AUTH_EXPIRED: 'ログインの有効期限が切れました。LINEで開き直してください。',
  AUTH_INVALID: 'ログインを確認できませんでした。LINEで開き直してください。',
  NOT_REGISTERED: 'このアカウントは登録されていません。',
  BAD_REQUEST: '入力内容を確認してください。',
};

export function describeError(code) {
  return ERROR_TEXT[code] ?? '通信に失敗しました。時間をおいて、もう一度お試しください。';
}

// 保存の失敗。通信やサーバーのエラーは、届いている可能性があるので失敗と断定しない
export function describeSaveError(code) {
  if (code === undefined || code === 'SERVER_ERROR') {
    return '保存できたか確認できませんでした。もう一度「保存」を押しても二重には保存されません。';
  }
  return `保存できませんでした。${describeError(code)}入力内容はこの端末に残っています。`;
}

// 開いた時から何か入力されたか
export function hasInput(form, openedDatetime) {
  return form.datetime !== openedDatetime
    || form.reaction !== ''
    || form.memo.trim() !== ''
    || form.items.some(({ food, amount }) => food.trim() || amount.trim());
}

const STALE_MS = 60 * 1000;

export function isStale(loadedAt, now) {
  return now - loadedAt > STALE_MS;
}

// サーバーの一覧に、読み込み中に保存して一覧にまだない記録を足す
export function mergeRecords(server, saved) {
  const ids = new Set(server.map((r) => r.id));
  return [...saved.filter((r) => !ids.has(r.id)), ...server];
}

// 食材の選択肢（重複なし）。今日の予定にあるものは「ほかの予定」に出さない
export function foodOptions(plans, today) {
  // 50文字を超える食材は保存できないので出さない
  const foods = (list) => list.flatMap((plan) => plan.foods).filter((food) => food.length <= 50);
  const todays = new Set(foods(plans.filter((plan) => plan.date === today)));
  const others = new Set(foods(plans).filter((food) => !todays.has(food)));
  return { today: [...todays], others: [...others] };
}

// 今日以降の予定を日付順にする
export function upcomingPlans(plans, today) {
  return plans.filter((plan) => plan.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

// 食材の欄を手入力にするか。入力中の欄と、選択肢にない食材は隠さない
export function isManualFood(food, options, focused) {
  const value = food.trim();
  return focused || (value !== '' && !options.today.includes(value) && !options.others.includes(value));
}
