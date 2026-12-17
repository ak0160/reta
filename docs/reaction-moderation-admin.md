# ReTA 研究者管理者の登録

研究者権限は Firebase Authentication のカスタムクレーム `retaAdmin: true` でのみ判定します。表示名、メールアドレス、クライアント側の設定値では付与できません。

## UID の確認

Firebase Console の Authentication > Users で研究者本人のアカウントを開き、UID をコピーします。メールアドレスではなく UID を指定します。

## クレームの付与（Cloud Shell などの信頼された管理環境）

Firebase プロジェクトの Authentication Admin 権限を持つ管理者として Cloud Shell を開き、プロジェクトを選択した後、次を実行します。サービスアカウント鍵や秘密情報はリポジトリへ保存しません。

```sh
mkdir -p ~/reta-admin-claims && cd ~/reta-admin-claims
npm init -y
npm install firebase-admin
export GOOGLE_CLOUD_PROJECT='reta-development'
export RETA_ADMIN_UID='Firebase Consoleで確認したUID'
node <<'NODE'
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
(async () => {
  initializeApp({ credential: applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT });
  const auth = getAuth();
  const uid = process.env.RETA_ADMIN_UID;
  if (!uid) throw new Error('RETA_ADMIN_UID is required');
  const user = await auth.getUser(uid);
  await auth.setCustomUserClaims(uid, { ...(user.customClaims || {}), retaAdmin: true });
  console.log(`Set retaAdmin for UID ${uid}. Sign out and sign in again to refresh the ID token.`);
})().catch(error => { console.error(error); process.exit(1); });
NODE
```

この処理は既存のカスタムクレームを維持し、`retaAdmin` のみ追加します。クレーム反映後、ReTA からログアウトして再ログインしてください。

## 権限の解除

同じ管理環境で対象ユーザーを取得し、既存クレームから `retaAdmin` を除いて `setCustomUserClaims` で保存します。解除後も再ログインが必要です。

削除した原文は `moderationArchives` に論理保管されます。通常の ReTA 画面と実験ログ画面からは表示せず、Firestore ルール上は `retaAdmin` クレームを持つアカウントだけが読めます。プロジェクトの IAM 管理者は Firebase Console からも閲覧できるため、Console のIAM権限も研究者に限定してください。
