# 全体ホストの構成とビルド

## 固定ソース

- Stack-chan v2.1.0: `b050a44592ab847f0f4c2ceb6eb350a02bcb609a`
- Moddable SDK 10.1.0: `2d54ac4308501a03f45d4fcfe33beee45ee44ac4`
- ESP-IDF v6.1: `fff9895c82d744c7237be8847347bdd1b07c6643`
- fontbm 0.7.1、Node.js 24.14.0、npm、Git、SDK用Windows C/C++ビルド環境を使用。

公式の中心はJavaScript/TypeScriptをXSで動かすModdableアプリです。`firmware/host/app` が全体ホストで、表情・行動・設定・MODを公式から利用し、M5Stack用入出力providerを交換しています。Arduinoへの置換ではありません。

`upstream/stack-chan` は固定コミットの無変更ソースです。配布ZIPには必要な上流ファイルの実体を含めています。Gitから取得する場合は `git submodule update --init --recursive` で取得します。

## Windowsで再ビルド

上記SDK、ESP-IDFと対応ツールチェーンを用意し、SDKのWindowsツールを先にビルドします。詳細はSDKの `documentation/devices/esp32.md` と公式Stack-chanの `firmware/docs/getting-started.md` を参照。Visual Studioのx86開発者コマンドプロンプトで次の環境を設定します。パスは自分の環境に合わせてください。

```bat
set MODDABLE=C:\dev\moddable
set FONTBM=C:\dev\fontbm\fontbm.exe
set IDF_PATH=C:\dev\esp-idf
set IDF_TOOLS_PATH=C:\dev\idf-tools
set PYTHONUTF8=1
set PATH=%MODDABLE%\build\bin\win\release;%PATH%
call "%IDF_PATH%\export.bat"
set SANNY_BUILD_ROOT=C:\dev\sanny-build
npm run build:host
```

WindowsではSDK、ESP-IDFと作業コピーを短い物理パスに置きます。長いパスはコンパイラーの引数長や生成TSファイルで失敗します。

`scripts/build-overlay.mjs` は全上流ファイルのSHA256を照合し、独立コピーへ差分と追加ファイルを適用します。既存の無関係なフォルダーや別版の作業コピーは上書きしません。変更後は新しい `SANNY_BUILD_ROOT` を選んでください。SDKのバージョンが違う場合は停止します。

出力は `%SANNY_BUILD_ROOT%\firmware\dist\bin\esp32\sanny\release\stack-chan-host\` の `bootloader.bin`、`partition-table.bin`、`xs_esp32.bin`。自動書き込みはありません。

Windowsシミュレーターは別の短い作業パスで `npm run build:sim`。生成された `firmware\dist\bin\win\mc\release\stack-chan-host\mc.dll` をSDKの `mcsim.exe` の単一引数として開き、240×240を選びます。実物の円形マスクやセンサーは再現されません。

PCテストはルートで `npm test`、作業コピーのfirmware内で `npm run test:sanny`。providerテストには `MODDABLE` が必要です。公式テストは上流 `firmware/package.json` を参照。

## 端末対応

| 機能 | 構成・制約 |
|---|---|
| LCD | GC9A01A 240×240、SCK10 MOSI11 CS9 DC8 RST14 BL2、40MHz |
| タッチ | CST816S 0x15、SDA6/SCL7、RST13。GPIO5割込みを使わずポーリング |
| IMU | QMI8658、同一I2C、加速度をgへ変換。物理軸・方向は実機確認対象 |
| RAM/Flash | Quad PSRAM 2MB、Flash 16MB、DIO/80MHz |
| 表情 | 140×120の領域を左50・上60へ。公式の目・口の形状と寸法、動きを維持し、横の配置間隔だけを詰める |
| 設定UI | 24pxの余白へステータスバー・ドロワーを配置。全設定画面の円形適合は未確認 |
| 音声 | 接続申告あり。短時間の共有I2S診断が可能。標準TTS・会話の音声ドライバーは無効 |
| サーボ等 | 公式noneドライバー。サーボ・カメラ・外付けLED等は初期化しない |
| 電源 | 専用PMICの残量・充電表示は未対応。deep sleepは追加しない |

タッチを公式の仮想3領域へ変換し、既存の撫で動作判定へ渡します。SDKの凍結処理の前にネットワークとSanny IOを登録するラッパーを追加しています。

2026-11-29の報告により、表示幅は200→168→140pxへ調整しました。通常の顔全体が上下6px動いても円の内側12pxへ収まることをテストしています。公式パーツの横座標を表示幅に合わせる変更です。専用設定 `faceWidth` がない機種では元の位置を維持します。

怒りマークは顔と別の部品で、公式の既定位置は左12・上12の角でした。`emoticonLayout` によって怒りとハートを左48・上44へ移し、汗・涙・眠気もそれぞれ円形内へ配置します。公式の素材・パルスや滴の動きは維持。呼び出し元が明示した位置は優先します。設定のない機種では元の位置を維持します。生成処理そのものへ設定が反映されることを追加テストで検査します。

ユーザーにより画面タップで時計バーが現れることを確認済みです。`--:--` は公式の時刻未設定表示です。Wi-Fi未設定で時刻同期していない現在の状態に対応します。

音声はINMP441とMAX98357A。BCLK15 / WS16 / mic DIN17 / amp DOUT18を使い、接続申告後に共有I2S診断の発音を確認しました。配線の導通・電圧とマイクの声への応答は未確認です。現在はホスト内の短時間診断のみ有効で、`diagnostics/audio` の旧独立試作とは異なります。公式TTS・口パク・会話への接続は残っています。詳細は`AUDIO_PROBE.md`、現在の全体仕様は`SANNY_IMPLEMENTED_SPEC.md`を参照。

## 書き込みと復元

導入はMicroPythonと既存保存領域の一部を置き換えます。個人情報を含む全Flashバックアップは別に保管してください。`sanny-tools/flash_backup.py` は二重読み出し照合と同一チップ確認付きの復元用ツールです。

書き込み位置はbootloader=0、partition=0x8000、app=0x10000。新規XS/MODとstorage領域の0xfa0000から0x50000バイトを初期化する構成です。NVSを意図的に消す手順は含みません。公式WebインストーラーのM5Stack用イメージは使わないでください。

復元はesptool 5系のあるPythonで実行します。`<backup>` は `backup.json` と `flash-a.bin`、`flash-b.bin` の非公開フォルダー、`<MAC>` はその本体MACです。

```bat
python sanny-tools\flash_backup.py restore --port COM7 --expected-mac <MAC> --directory <backup> --confirm-restore RESTORE-THIS-SANNY
```

バックアップ2本・メタデータ・本体識別を照合し、全Flashを書き戻して照合します。その後USB抜き差しまたはRESETで起動し、元アプリとセーブを確認します。書き戻しを伴う復元試験は2026-12-01に実施済み（書き戻し・照合・元アプリ起動を確認し、最新ビルドを再導入済み）。

## 円形の吹き出し

吹き出しは左右48・下40pxへ配置します。通常の吹き出しは幅144px、短文時44px高で、長文は折り返して高さを制限します。完全な文字行単位の上限にするため、表示範囲を超える長文は一度に全文を表示しません。素材・色・文字更新処理は公式を維持し、専用設定のない機種は元の既定位置を維持します。

日本語はSannyJP-16を使用します。Noto Sans JP Sans2.004のサブセットで、静的TTF、文字一覧、OFL全文、SOURCE.jsonをボードoverlayのfontsへ同梱します。通常ビルドでは生成済みTTFを使います。再生成時のみfonttools==4.69.1を用意し、`python scripts/build-sanny-font.py <NotoSansJP-VF.ttf> --license <OFL>`を実行します。スクリプトは元TTFのSHA-256を検査します。
