// DOMの組み立て。文字列はすべて textContent で入れる（HTMLとして解釈させない）
import { REACTIONS, MAX_ITEMS, formatDay, groupByDay } from './lib.js';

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
  const foods = record.items.map(({ food, amount }) => (amount ? `${food} ${amount}` : food)).join('・');
  const nodes = [head, element('p', foods, 'record-text')];
  if (record.memo) nodes.push(element('p', record.memo, 'record-text memo'));
  return card(...nodes);
}

// 今日: 日付と今日の記録
export function todayView(today, records, { loading, onAdd }) {
  const list = records.filter((record) => record.datetime.startsWith(today));
  const nodes = [element('h2', formatDay(today), 'day'), button('＋ 記録する', onAdd, 'primary wide')];
  if (list.length) nodes.push(...groupByDay(list)[0].records.map(recordCard));
  else if (!loading) nodes.push(card(element('p', '今日の記録はまだありません。')));
  return nodes;
}

export function historyView(records, { loading }) {
  if (!records.length) return loading ? [] : [card(element('p', '記録はまだありません。'))];
  return groupByDay(records).flatMap((group) => [element('h2', formatDay(group.date), 'day'), ...group.records.map(recordCard)]);
}

export function plansView() {
  return [card(element('p', '予定の表示は準備中です。'))];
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
export function formView(form, { notice, onChange, onSave, onCancel, onSaveAsNew, onDiscard }) {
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
    rows.lastElementChild.querySelector('input').focus();
  }, 'secondary wide');

  function renderRows() {
    rows.replaceChildren(...form.items.map((item, index) => {
      const row = element('div', '', 'item-row');
      const food = input('text', item.food, update(item, 'food'));
      food.placeholder = '食材';
      food.setAttribute('aria-label', `食材${index + 1}`);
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
      row.append(food, amount, remove);
      return row;
    }));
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
