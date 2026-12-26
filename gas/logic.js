// GASとNodeの両方で読む純粋な処理

// LINEのトークン検証結果から、利用を許可するかを判定する
function judgeAuth(status, body, allowedUsers) {
  if (status !== 200) {
    const expired = /expired/i.test(body.error_description || '');
    return { ok: false, code: expired ? 'AUTH_EXPIRED' : 'AUTH_INVALID' };
  }
  const sub = body.sub;
  if (!sub) return { ok: false, code: 'AUTH_INVALID' };
  // 継承プロパティ（toStringなど）は許可しない
  if (!Object.prototype.hasOwnProperty.call(allowedUsers, sub)) {
    return { ok: false, code: 'NOT_REGISTERED', userId: sub };
  }
  return { ok: true, name: allowedUsers[sub] };
}

if (typeof module !== 'undefined') module.exports = { judgeAuth };
