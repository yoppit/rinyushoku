# 離乳食ノート Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 夫婦2人がiPhoneのLINEで離乳食を記録・確認できるミニアプリを0円で作る。

**Architecture:** `docs/` の静的ページ（LIFF）が、IDトークンと操作内容をGASのウェブアプリへPOSTする。GASは毎回トークンを検証し、非公開スプレッドシートを読み書きする。判定・整形などの純粋な処理は別ファイルに分け、Nodeでテストする。

**Tech Stack:** HTML/CSS/JavaScript（ESモジュール、ビルドなし）、LIFF SDK v2（`https://static.line-scdn.net/liff/edge/2/sdk.js`）、Google Apps Script（clasp）、`node --test`

**Spec:** `notes/specs/2026-12-27-rinyushoku-design.md`

## Global Constraints

- 費用0円。npmの依存はアプリに入れない（`clasp` は開発ツール）
- 背景 `#f4f6f5`、カード白、アクセント `#1f6b4a`、角丸12px、ボタン高さ44px以上、上部に「離乳食ノート」、Inter + Noto Sans JP、手書きCSS
- 画面はIDトークンだけを送る。ユーザーIDや表示名は送らない
- ユーザーID、呼び名、チャネルIDはスクリプトプロパティに置く。コードに書かない
- 画面の描画は `textContent` / `createElement` のみ（`innerHTML` 禁止）
- コメントとコミットメッセージは日本語、識別子は英語
- コミット、公開リポジトリの作成・push、GASのデプロイは、ユーザーの指示・確認の後だけ
- テストや見本に子供の情報・実際のユーザーIDを書かない

## Review Focus

1. 保存はできたのに応答が届かず、もう一度保存した → 記録は1件のまま（Task 3 `isDuplicate`）
2. 入力中にIDトークンが切れた → 入力内容が残り、再読み込みは1回だけ（Task 1 `nextAuthStep`、Task 4 下書き）
3. シートを手で編集した（日付セル、空行、壊れたJSON） → 画面は落ちずに表示（Task 3 `rowToRecord`、Task 5 `rowToPlan`）
4. `=1+1` や `<b>` を入力した → 文字のまま保存・表示（Task 3 `asText`、Task 4 `textContent`）
5. 日本時間の0〜9時 → 「今日」が前日にならない（Task 4 `todayString`）

## ファイル構成

| ファイル | 役割 |
|---|---|
| `gas/logic.js` | 認証判定、入力チェック、行の変換（GASのAPIを使わない） |
| `gas/Code.js` | `doPost`、トークン検証、シート読み書き、`setup` |
| `gas/appsscript.json` | マニフェスト |
| `docs/index.html`, `docs/style.css` | 画面の骨組みと見た目 |
| `docs/js/config.js` | `LIFF_ID`、`API_URL`（公開してよい値） |
| `docs/js/api.js` | LIFF初期化、API呼び出し、期限切れの回復 |
| `docs/js/lib.js` | 日付、入力チェック、食材の選択肢、コピー文面（純粋な処理） |
| `docs/js/app.js`, `docs/js/views.js` | 状態・タブ切替 / 描画 |
| `docs/package.json` | `{"type":"module"}`（テスト用） |
| `tests/*.test.mjs`, `package.json` | `npm test` = `node --test tests/` |

## 共通の型

```
Item      = { food: string, amount: string }
Input     = { id: string, datetime: "YYYY-MM-DDTHH:mm", items: Item[], reaction: "よく食べた"|"ふつう"|"残した", memo: string }
Record    = Input + { author: string }
Plan      = { date: "YYYY-MM-DD", foods: string[], memo: string }
Request   = { idToken: string, action: "me"|"list"|"add", record?: Input }
Response  = { ok: true, data } | { ok: false, code, userId? }
code      = "AUTH_EXPIRED" | "AUTH_INVALID" | "NOT_REGISTERED" | "BAD_REQUEST" | "SERVER_ERROR"
data      = me: { name } / list: { name, records: Record[], plans: Plan[] } / add: { record: Record }
```

---

### Task 1: ログインと本人確認（コード）

**Files:** Create `.gitignore`, `package.json`, `gas/{logic.js,Code.js,appsscript.json}`, `docs/{index.html,style.css,package.json}`, `docs/js/{config.js,api.js,app.js}`, `tests/auth.test.mjs`

**Interfaces — Produces:**
- `judgeAuth(status: number, body: object, allowedUsers: {[sub]: name}) -> {ok:true, name} | {ok:false, code, userId?}`（`gas/logic.js`、`module.exports` は `typeof module !== 'undefined'` の時だけ）
- `callApi(action: string, extra?: object) -> Promise<data>`（失敗は `ApiError{code, userId?}` を投げる）
- `nextAuthStep(isInClient: boolean, alreadyRetried: boolean) -> "relogin" | "reload" | "giveUp"`

- [ ] **Step 1: 失敗するテストを書く**（`tests/auth.test.mjs`）

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import logic from '../gas/logic.js';
import { nextAuthStep } from '../docs/js/api.js';

const users = { Uaaa: 'ママ' };
test('許可された人', () => assert.deepEqual(logic.judgeAuth(200, { sub: 'Uaaa' }, users), { ok: true, name: 'ママ' }));
test('未登録は本人のIDを返す', () => assert.deepEqual(logic.judgeAuth(200, { sub: 'Uzzz' }, users), { ok: false, code: 'NOT_REGISTERED', userId: 'Uzzz' }));
test('期限切れ', () => assert.deepEqual(logic.judgeAuth(400, { error_description: 'IdToken expired.' }, users), { ok: false, code: 'AUTH_EXPIRED' }));
test('不正なトークンはIDを返さない', () => assert.deepEqual(logic.judgeAuth(400, { error_description: 'Invalid IdToken.' }, users), { ok: false, code: 'AUTH_INVALID' }));
test('継承プロパティは許可しない', () => assert.equal(logic.judgeAuth(200, { sub: 'toString' }, users).ok, false));
test('回復手順', () => {
  assert.equal(nextAuthStep(true, false), 'reload');
  assert.equal(nextAuthStep(false, false), 'relogin');
  assert.equal(nextAuthStep(true, true), 'giveUp');
});
```

- [ ] **Step 2:** `npm test` → モジュールがなく FAIL
- [ ] **Step 3: 実装**
  - `Code.js`: `doPost(e)` は `JSON.parse(e.postData.contents)` → `verify(idToken)`（`UrlFetchApp.fetch` で `https://api.line.me/oauth2/v2.1/verify` にフォーム形式の `id_token` と `client_id`、`muteHttpExceptions: true`）→ `judgeAuth` → 成功時だけ action を処理。例外は `SERVER_ERROR`（詳細は返さず `console.error`。トークンはログに出さない）。応答は `ContentService` のJSON
  - スクリプトプロパティ: `CHANNEL_ID`、`ALLOWED_USERS`（例の形 `{"<userId>":"<呼び名>"}`。未設定は `{}`）、`SPREADSHEET_ID`
  - `appsscript.json`: `timeZone: Asia/Tokyo`、`runtimeVersion: V8`、`webapp: {executeAs: "USER_DEPLOYING", access: "ANYONE_ANONYMOUS"}`、`oauthScopes`: `spreadsheets`, `script.external_request`
  - `api.js`: `liff.init({liffId})`、未ログインかつLINE外なら `liff.login()`。`fetch(API_URL, {method:'POST', body: JSON.stringify(...)})`（ヘッダーは付けない）。`AUTH_EXPIRED` は `nextAuthStep` に従い、`sessionStorage` に再試行済みを記録（成功時に消す）。`relogin` は `liff.logout(); liff.login()`。`nextAuthStep` はNodeから読めるよう、読み込み時に `window` / `liff` へ触れない
  - 画面: 見出し、呼び名の表示。`NOT_REGISTERED` は自分のユーザーIDと「登録してください」、`giveUp` は「LINEで開き直してください」
  - `.gitignore`: `node_modules/`, `.clasprc.json`, `.clasp.json`
- [ ] **Step 4:** `npm test` → PASS

### Task 2: 公開・デプロイと実機確認（ユーザー操作あり）

**Interfaces — Produces:** 公開URL、`config.js` の `LIFF_ID` / `API_URL`

- [ ] **Step 1:** ユーザーに手順を案内: LINE Developersでプロバイダーと「LINEミニアプリ」チャネル（地域は日本）を作成し、**本番用**のチャネルIDとLIFF IDを控える。Scopeは `openid` と `profile`
- [ ] **Step 2:** `npm i -g @google/clasp`、ユーザーが Apps Script API を有効化（https://script.google.com/home/usersettings）し `! clasp login`
- [ ] **Step 3:** ユーザーに確認してから、スクリプト作成・push・ウェブアプリとしてデプロイ。`CHANNEL_ID` はエディタのプロジェクト設定でユーザーが入力。権限の承認はエディタで関数を一度実行して行う
- [ ] **Step 4:** ユーザーに確認してから、コミット、公開リポジトリ `rinyushoku` の作成・push、Pages（`main` の `/docs`）有効化。コミットのメールはGitHubのnoreplyを使うかも確認する（公開されるため）
- [ ] **Step 5:** 本番用のエンドポイントURLにPagesのURLを設定（ユーザー操作）
- [ ] **Step 6:** iPhoneで確認: 開ける → 自分のIDが表示される → `ALLOWED_USERS` に登録 → 呼び名が表示される。2人とも行う。本番用LIFF URLが審査なしで開けない場合は止めて相談する

### Task 3: 記録のAPI

**Files:** Modify `gas/logic.js`, `gas/Code.js` / Create `tests/record.test.mjs`

**Interfaces — Produces**（`gas/logic.js`）:
- `validateInput(input) -> Input | null`（前後の空白を除き、食材も量も空の行は捨てる。食材は1〜20行・各50字、量は30字、メモは500字まで。量だけの行は不可）
- `asText(s: string) -> string`（先頭に `'` を付ける）
- `recordToRow(input, author, createdAt: string) -> any[7]`（列: ID、日時 `YYYY-MM-DD HH:mm`、食材と量JSON、様子、メモ、記録者、作成日時。文字列はすべて `asText`）
- `rowToRecord(row: any[]) -> Record | null`（日時は文字列でもDateでもJSTで整形。IDか日時がなければ `null`、JSONが壊れていれば `items: []`）
- `isDuplicate(ids: string[], id: string) -> boolean`
- `setup()`（`Code.js`: `SPREADSHEET_ID` がなければ作成して保存。`記録` `予定` シートと見出しを作り、タイムゾーンをAsia/Tokyoに。何度実行しても壊さない）

- [ ] **Step 1: テスト**

```js
const input = { id: 'a1', datetime: '2027-01-18T10:00', items: [{ food: ' にんじん ', amount: '小さじ1' }, { food: '', amount: '' }], reaction: 'ふつう', memo: '=1+1' };
test('整える', () => assert.deepEqual(logic.validateInput(input).items, [{ food: 'にんじん', amount: '小さじ1' }]));
test('不正な入力', () => {
  for (const bad of [{ ...input, items: [] }, { ...input, items: [{ food: '', amount: '1' }] }, { ...input, reaction: 'x' }, { ...input, datetime: '' }, { ...input, id: '' }, { ...input, memo: 'a'.repeat(501) }, null])
    assert.equal(logic.validateInput(bad), null);
});
test('数式にしない', () => assert.equal(logic.recordToRow(logic.validateInput(input), 'ママ', '2027-01-18 10:01')[4], "'=1+1"));
test('日付セルを読める', () => assert.equal(logic.rowToRecord(['a1', new Date('2027-01-18T01:00:00Z'), '[]', 'ふつう', '', 'ママ', '']).datetime, '2027-01-18T10:00'));
test('壊れた行', () => {
  assert.equal(logic.rowToRecord(['', '', '', '', '', '', '']), null);
  assert.deepEqual(logic.rowToRecord(['a1', '2027-01-18 10:00', '{', '', '', '', '']).items, []);
});
test('二重保存', () => assert.equal(logic.isDuplicate(['a1'], 'a1'), true));
```

- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 実装。`add` は `LockService` のロック内で重複確認と追記。重複は成功として返す。`記録者` は `judgeAuth` の `name`。`list` は `records` を日時の新しい順で返し、`plans` はこの時点では `[]`
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** 認証と書き込みをOpusのサブエージェントにレビューさせ、指摘を反映

### Task 4: 記録の画面

**Files:** Modify `docs/{index.html,style.css}`, `docs/js/app.js` / Create `docs/js/{lib.js,views.js}`, `tests/lib.test.mjs`

**Interfaces — Consumes:** `callApi('list')`, `callApi('add', {record})` / **Produces**（`lib.js`）:
- `todayString(now: Date) -> "YYYY-MM-DD"`（端末の現地時刻）
- `formatDay(date: "YYYY-MM-DD") -> "1月18日（月）"`
- `groupByDay(records) -> [{date, records}]`（日も時刻も新しい順）
- `checkForm(form) -> string | null`（エラー文。条件は `validateInput` と同じ）

- [ ] **Step 1: テスト**

```js
test('朝9時前でも当日', () => assert.equal(todayString(new Date(2027, 0, 18, 0, 30)), '2027-01-18'));
test('日付表示', () => assert.equal(formatDay('2027-01-18'), '1月18日（月）'));
test('新しい順', () => assert.deepEqual(groupByDay([{ datetime: '2027-01-17T08:00' }, { datetime: '2027-01-18T08:00' }, { datetime: '2027-01-18T12:00' }]).map(g => [g.date, g.records.length, g.records[0].datetime.slice(11)]), [['2027-01-18', 2, '12:00'], ['2027-01-17', 1, '08:00']]));
test('入力チェック', () => {
  assert.equal(checkForm({ datetime: '2027-01-18T10:00', items: [{ food: 'かぼちゃ', amount: '' }], reaction: 'ふつう', memo: '' }), null);
  assert.match(checkForm({ datetime: '2027-01-18T10:00', items: [], reaction: 'ふつう', memo: '' }), /食材/);
});
```

- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 実装。下部タブ（今日 / 記録 / 予定、線画SVGアイコン、`env(safe-area-inset-bottom)`）。今日: 日付、今日の記録、「＋ 記録する」。記録する: 日時は現在、食材と量の行追加、様子は3択（初期選択なし）、メモ、保存（送信中は無効）、キャンセル。ID は `crypto.randomUUID()` をフォームを開いた時に作る。下書きは `localStorage` に入力のたびに保存し、保存成功・キャンセルで消し、起動時に残っていれば復元。読み込み中と失敗の表示も付ける
- [ ] **Step 4:** `npm test` → PASS。`config.js` を仮の値にせず、ローカルサーバー上でLIFFとAPIを差し替えた確認用ページ（スクラッチパッド）で画面幅390pxの表示を確認
- [ ] **Step 5:** ユーザー確認のうえデプロイ・pushし、iPhoneで保存と表示、相手の端末での表示を確認

### Task 5: 予定と食材プルダウン

**Files:** Modify `gas/logic.js`, `gas/Code.js`, `docs/js/{lib.js,views.js,app.js}`, tests

**Interfaces — Produces:**
- `splitFoods(cell) -> string[]`、`rowToPlan(row) -> Plan | null`（`gas/logic.js`。予定日がDateでも文字列でも可、日付か食材がなければ `null`）
- `foodOptions(plans, today) -> {today: string[], others: string[]}`、`upcomingPlans(plans, today) -> Plan[]`（`lib.js`）

- [ ] **Step 1: テスト**

```js
test('区切り', () => assert.deepEqual(logic.splitFoods(' にんじん 、、10倍がゆ、 '), ['にんじん', '10倍がゆ']));
test('手書きの予定行', () => {
  assert.equal(logic.rowToPlan([new Date('2027-01-17T15:00:00Z'), 'とうふ', '']).date, '2027-01-18');
  assert.equal(logic.rowToPlan(['2027/1/8', 'とうふ', '']).date, '2027-01-08');
  assert.equal(logic.rowToPlan(['', 'とうふ', '']), null);
});
const plans = [{ date: '2027-01-17', foods: ['かぼちゃ', 'にんじん'] }, { date: '2027-01-19', foods: ['とうふ'] }, { date: '2027-01-18', foods: ['にんじん'] }];
test('選択肢は重複なし', () => assert.deepEqual(foodOptions(plans, '2027-01-18'), { today: ['にんじん'], others: ['かぼちゃ', 'とうふ'] }));
test('今日以降を日付順', () => assert.deepEqual(upcomingPlans(plans, '2027-01-18').map(p => p.date), ['2027-01-18', '2027-01-19']));
```

- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 実装。`list` が `plans` を返す。今日タブに今日の予定、予定タブに一覧（献立名は「＋」でつなぐ、閲覧のみ）。食材欄は `<optgroup label="今日の予定">` / `"ほかの予定"` / 末尾「その他（手入力）」で、選ぶと入力欄。予定がない・取得できない時は入力欄だけ。下書き復元時に選択肢にない食材は「その他」で復元
- [ ] **Step 4:** `npm test` → PASS、画面を確認
- [ ] **Step 5:** ユーザー確認のうえ反映し、シートに予定を入力してiPhoneで確認

### Task 6: コピー

**Files:** Modify `docs/js/{lib.js,views.js}`, `tests/lib.test.mjs`

**Interfaces — Produces:** `copyText(record) -> string`、`copyAllText(records) -> string`

- [ ] **Step 1: テスト**

```js
const r = { datetime: '2027-01-18T10:00', author: 'ママ', items: [{ food: '10倍がゆ', amount: '小さじ3' }, { food: 'にんじん', amount: '小さじ1' }], reaction: 'よく食べた', memo: '食後の様子は変わりなし。' };
const text = '1月18日（月）10:00 記録: ママ\n10倍がゆ 小さじ3・にんじん 小さじ1\n様子: よく食べた\nメモ: 食後の様子は変わりなし。';
test('形式', () => assert.equal(copyText(r), text));
test('量とメモが空', () => assert.equal(copyText({ ...r, items: [{ food: 'とうふ', amount: '' }], memo: '' }), '1月18日（月）10:00 記録: ママ\nとうふ\n様子: よく食べた'));
test('すべてコピー', () => assert.equal(copyAllText([r, r]), `${text}\n\n${text}`));
```

- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 実装。各記録の「コピー」と記録タブの「すべてコピー」。`navigator.clipboard.writeText` をタップ内で呼び、成功は「コピー済み ✓」、失敗は「コピーできませんでした」
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** ブランチ全体をOpusのサブエージェントにレビューさせ反映。ユーザー確認のうえ反映し、iPhoneでメモ帳などに貼り付けて確認

README はユーザーの指示があってから作成する。
