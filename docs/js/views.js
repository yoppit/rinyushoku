// DOMの組み立て。文字列はすべて textContent で入れる（HTMLとして解釈させない）
import { REACTIONS, MAX_ITEMS, formatDay, groupByDay, upcomingPlans, isManualFood, formatItems, copyText, copyAllText } from './lib.js';

// 「その他（手入力）」の値。食材は前後の空白を除くので、重ならない
const OTHER = ' other';

export function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function card(...nodes) {
  const node = element('section', '', 'card');
  node.append(...nodes);
  return node;
}

export function button(text, onClick, className = '') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

// 直前のコピー結果。一覧を描き直しても表示を保つ。内容が変わったボタンは元の表示に戻る
let lastCopy = null;

export function resetCopy() {
  lastCopy = null;
}

function copyButton(key, label, text, className = '') {
  const node = button('', () => {
    const done = (result) => {
      lastCopy = { key, text, result };
      // 書き込みを待つ間に描き直されることがあるので、今あるボタンをすべて更新する
      for (const other of document.querySelectorAll('.copy')) other.showCopyResult();
    };
    const failed = () => done('コピーできませんでした');
    if (!navigator.clipboard) {
      failed();
      return;
    }
    // iOSはタップの処理内で呼ばないと失敗する
    navigator.clipboard.writeText(text).then(() => done('コピー済み ✓'), failed);
  }, `secondary copy ${className}`.trim());
  node.showCopyResult = () => {
    node.textContent = lastCopy?.key === key && lastCopy.text === text ? lastCopy.result : label;
  };
  node.showCopyResult();
  return node;
}

// 線画アイコン（24×24）
const ICONS = {
  today: ['M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8', 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19'],
  history: ['M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M9 8h6M9 12h6M9 16h4'],
  plans: ['M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M4 10h16M8 3v4M16 3v4'],
};
const TABS = [['today', '今日'], ['history', '記録'], ['plans', '予定']];

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name]) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export function tabBar(current, onSelect) {
  return TABS.map(([name, label]) => {
    const node = button('', () => onSelect(name), 'tab');
    node.append(icon(name), element('span', label));
    if (name === current) node.setAttribute('aria-current', 'page');
    return node;
  });
}

function recordCard(record) {
  const head = element('div', '', 'record-head');
  head.append(
    element('span', record.datetime.slice(11), 'record-time'),
    element('span', record.author, 'record-author'),
    element('span', record.reaction, 'badge'),
  );
  const nodes = [head];
  const foods = formatItems(record.items);
  if (foods) nodes.push(element('p', foods, 'record-text'));
  if (record.memo) nodes.push(element('p', record.memo, 'record-text memo'));
  nodes.push(copyButton(record.id, 'コピー', copyText(record)));
  return card(...nodes);
}

// 献立名は食材を「＋」でつなぐ
// 食材を左、備考を右に並べる。備考がなければ食材が全幅になる
function planRow(plan) {
  const row = element('div', '', 'plan');
  row.append(element('p', plan.foods.join('＋'), 'record-text'));
  if (plan.memo) row.append(element('p', plan.memo, 'record-text memo'));
  return row;
}

// 今日: 日付、今日の予定、今日の記録
export function todayView(today, records, { plans, loading, onAdd }) {
  const list = records.filter((record) => record.datetime.startsWith(today));
  const todays = plans.filter((plan) => plan.date === today);
  const nodes = [element('h2', formatDay(today), 'day')];
  if (todays.length) nodes.push(card(element('h2', '今日の予定'), ...todays.map(planRow)));
  else if (!loading) nodes.push(card(element('h2', '今日の予定'), element('p', '今日の予定はありません。')));
  nodes.push(button('＋ 記録する', onAdd, 'primary wide'));
  if (list.length) nodes.push(...groupByDay(list)[0].records.map(recordCard));
  else if (!loading) nodes.push(card(element('p', '今日の記録はまだありません。')));
  return nodes;
}

export function historyView(records, { loading }) {
  if (!records.length) return loading ? [] : [card(element('p', '記録はまだありません。'))];
  const groups = groupByDay(records);
  // 画面の並びのままコピーする
  const all = copyAllText(groups.flatMap((group) => group.records));
  return [
    copyButton('all', 'すべてコピー', all, 'wide'),
    ...groups.flatMap((group) => [element('h2', formatDay(group.date), 'day'), ...group.records.map(recordCard)]),
  ];
}

// 予定: 今日以降を日付順（閲覧のみ）
export function plansView(today, plans, { loading }) {
  const list = upcomingPlans(plans, today);
  if (!list.length) return loading ? [] : [card(element('p', '今日以降の予定はありません。'))];
  const dates = [...new Set(list.map((plan) => plan.date))];
  return dates.flatMap((date) => [
    element('h2', formatDay(date), 'day'),
    card(...list.filter((plan) => plan.date === date).map(planRow)),
  ]);
}

function field(label, control) {
  const node = element('label', '', 'field');
  node.append(element('span', label, 'label'), control);
  return node;
}

function input(type, value, onInput) {
  const node = document.createElement(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') node.type = type;
  node.value = value;
  // iOSの日時入力は change しか発火しないことがある
  for (const type of ['input', 'change']) node.addEventListener(type, () => onInput(node.value));
  return node;
}

// 記録する: 入力のたびに form を書き換えて onChange を呼ぶ
export function formView(form, { notice, options, onChange, onSave, onCancel, onSaveAsNew, onDiscard }) {
  const update = (target, key) => (value) => {
    target[key] = value;
    onChange();
  };

  const datetime = input('datetime-local', form.datetime, (value) => update(form, 'datetime')(value.slice(0, 16)));

  const rows = element('div', '', 'items');
  const addRow = button('＋ 食材を追加', () => {
    form.items.push({ food: '', amount: '' });
    onChange();
    renderRows();
    rows.lastElementChild.querySelector('select:not([hidden]), input:not([hidden])').focus();
  }, 'secondary wide');

  let foodChoices = options; // 予定から作る食材の選択肢
  const manual = new WeakSet(); // 手入力にしている行
  let foodFields = []; // 行ごとの選択肢の反映

  // 食材の欄。予定がなければ入力欄だけにする。
  // 予定はあとから届くことがあるので、入力欄は作り直さず、表示だけ切り替える
  function foodField(item, index) {
    const select = document.createElement('select');
    select.setAttribute('aria-label', `食材${index + 1}の選択`);
    const text = input('text', item.food, update(item, 'food'));
    text.placeholder = '食材';

    const apply = () => {
      const { today, others } = foodChoices;
      const available = today.length + others.length > 0;
      select.hidden = !available;
      text.setAttribute('aria-label', available ? `食材${index + 1}の手入力` : `食材${index + 1}`);
      if (!available) {
        text.hidden = false;
        return;
      }
      if (isManualFood(item.food, foodChoices, document.activeElement === text)) manual.add(item);
      const placeholder = new Option('食材を選ぶ', '');
      const groups = [['今日の予定', today], ['ほかの予定', others]]
        .filter(([, foods]) => foods.length)
        .map(([label, foods]) => {
          const group = document.createElement('optgroup');
          group.label = label;
          group.append(...foods.map((food) => new Option(food, food)));
          return group;
        });
      select.replaceChildren(placeholder, ...groups, new Option('その他（手入力）', OTHER));
      select.value = manual.has(item) ? OTHER : item.food.trim();
      text.hidden = !manual.has(item);
    };

    select.addEventListener('change', () => {
      if (select.value === OTHER) {
        manual.add(item);
        text.value = '';
      } else {
        manual.delete(item);
        text.value = select.value;
      }
      text.hidden = !manual.has(item);
      update(item, 'food')(text.value);
      if (manual.has(item)) text.focus();
    });

    const node = element('div', '', 'food-field');
    node.append(select, text);
    return { node, apply };
  }

  function renderRows() {
    foodFields = [];
    rows.replaceChildren(...form.items.map((item, index) => {
      const row = element('div', '', 'item-row');
      const food = foodField(item, index);
      foodFields.push(food);
      const amount = input('text', item.amount, update(item, 'amount'));
      amount.placeholder = '量';
      amount.setAttribute('aria-label', `量${index + 1}`);
      const remove = button('×', () => {
        form.items.splice(index, 1);
        onChange();
        renderRows();
      }, 'secondary');
      remove.setAttribute('aria-label', `食材${index + 1}を削除`);
      remove.disabled = form.items.length === 1;
      row.append(food.node, amount, remove);
      return row;
    }));
    foodFields.forEach((food) => food.apply());
    addRow.disabled = form.items.length >= MAX_ITEMS;
  }
  renderRows();

  const items = element('fieldset');
  items.append(element('legend', '食材と量', 'label'), rows, addRow);

  const choices = element('div', '', 'choices');
  choices.append(...REACTIONS.map((reaction) => {
    const radio = input('radio', reaction, () => update(form, 'reaction')(reaction));
    radio.name = 'reaction';
    radio.checked = form.reaction === reaction;
    const label = element('label', '', 'choice');
    label.append(radio, element('span', reaction));
    return label;
  }));
  const reactions = element('fieldset');
  reactions.append(element('legend', '食べた様子', 'label'), choices);

  const memo = input('textarea', form.memo, update(form, 'memo'));
  memo.rows = 3;

  const message = element('p', '', 'error');
  message.setAttribute('role', 'alert');
  const save = element('button', '保存', 'primary wide');
  save.type = 'submit';
  const cancel = button('キャンセル', onCancel, 'secondary wide');

  // 保存済みの内容と違うときの選択肢
  const saveAsNew = button('別の記録として保存', onSaveAsNew, 'primary wide');
  const discard = button('破棄する', onDiscard, 'secondary wide');
  saveAsNew.hidden = true;
  discard.hidden = true;
  let conflict = false;

  // 送信中は全体を操作できないようにする
  const all = element('fieldset');
  all.append(field('日時', datetime), items, reactions, field('体調・メモ', memo), message, save, cancel, saveAsNew, discard);
  const node = element('form', '', 'card');
  node.noValidate = true;
  node.append(element('h2', '記録する'), ...(notice ? [element('p', notice, 'notice')] : []), all);
  // キーボードの改行で、意図せず保存されないようにする（変換の確定は除く）
  node.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.target.tagName !== 'INPUT') return;
    event.preventDefault();
    event.target.blur();
  });
  node.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!conflict) onSave();
  });

  return {
    node,
    // 変わらないときは触らない（開いている選択肢を閉じないように）
    setFoodOptions(next) {
      if (JSON.stringify(next) === JSON.stringify(foodChoices)) return;
      foodChoices = next;
      foodFields.forEach((food) => food.apply());
    },
    setSaving(saving) {
      all.disabled = saving;
      save.textContent = saving ? '保存中…' : '保存';
    },
    showConflict() {
      conflict = true;
      save.hidden = true;
      cancel.hidden = true;
      saveAsNew.hidden = false;
      discard.hidden = false;
      this.showError('前回の送信で、違う内容がすでに保存されています。今の内容を別の記録として保存するか、破棄してください。');
      discard.scrollIntoView({ block: 'nearest' });
    },
    showError(text) {
      message.textContent = text;
      if (text) message.scrollIntoView({ block: 'nearest' });
    },
  };
}
