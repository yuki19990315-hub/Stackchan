# サンニー移植版の出典とライセンス

## Stack chan

Copyright 2021 Shinya Ishikawa and the Stack-chan contributors. 公式リポジトリの`LICENSE`（Apache License 2.0）をそのまま同梱しています。各ファイルの元の著作権・ライセンス表示も保持しています。

ソース: https://github.com/stack-chan/stack-chan/tree/b050a44592ab847f0f4c2ceb6eb350a02bcb609a

移植版は公式製品の配布物ではありません。サンニー用の設定と追加コードはApache License 2.0です。変更ファイルの一覧と内容は`docs/SANNY_BUILD.md` と `port/patches/sanny-v2.1.0.patch`を参照してください。

## Moddable SDK

SDK 10.1.0（`2d54ac4308501a03f45d4fcfe33beee45ee44ac4`）を使用します。RuntimeにはLGPL 3.0以降、SDKの例や一部ドライバーにはCC BY 4.0など、ツールにはGPL 3.0以降が適用されます。SDK一式をApacheと呼び替えません。

`firmware/host/platforms/sanny/sdk-lockdowndevice.js`はSDKの`modules/embedded/system/lockdowndevice.js`の無変更コピーです。Copyright 2026 Moddable Tech, Inc.、LGPL 3.0以降のヘッダーを保持しています。SDKの`licenses/lgpl-3.0.txt`と`licenses/NOTICE`を`licenses/`へ同梱します。

`firmware/host/platforms/sanny/audioin.js`はSDKの`modules/embedded/io/audio/in/esp32/`にある同名ファイルの無変更コピー、`audioin.c`は同ファイルのコピーにサンニー向けの変更（`SANNY:`コメント付き：常時ステレオ両スロット受信＋モノラル抽出をWS-high側へ変更＋Philipsフォーマット強制（未定義のFORMAT_I2SマクロでMSBが選択されサンプルが1bitずれていたため）、録音中の電源管理ロック（弱いバッテリー電源での周波数変動ノイズ対策、効果は未検証）、チャンネル開始直後の約200ms分のフレーム破棄（起動後初回録音だけに入る大きなノイズの対策））を加えたものです（Copyright 2024-2026 Moddable Tech, Inc.、LGPL 3.0以降）。サブプラットフォーム構成ではSDK側マニフェストのモジュール登録が届かないため、プラットフォーム内に同梱して`embedded:io/audio/in`として登録しています。

`firmware/host/platforms/sanny/pins-audioout/`の`audioout.js`、`sbc_decoder.c`、`sbc_decoder.h`、`dvi_adpcm_decode.c`はSDKの`modules/pins/i2s/`にある同名ファイルの無変更コピー、`audioout.c`は同ファイルのコピーにサンニー向けの変更（`SANNY:`コメント付き：再生開始時の無音プリロール＋20msフェードインと、停止時の最終バッファのフェードアウト＋無音フラッシュでポップ音を抑制、再生中の電源管理ロック（同上、効果は未検証））を加えたものです（Moddable Tech, Inc.、LGPL 3.0以降）。同じ理由でプラットフォーム内に同梱し、`pins/audioout`として登録しています。

GC9A01液晶ドライバーとバックライトの実装はSDKから参照します。ファームウェアを再配布する場合は、使用したSDKの対応するソースと再ビルド手順も保持してください。固定したSDKソースのURL:
https://github.com/Moddable-OpenSource/moddable/tree/2d54ac4308501a03f45d4fcfe33beee45ee44ac4

## フォントとその他の同梱コード

公式に含まれる`StackchanCJK-Regular.LICENSE.txt`（SIL OFL 1.1）、`k8x12`などの出典文書、各vendorのLICENSE・NOTICE、avatar-nativeのBoost Software Licenseを元の場所に保持しています。追加の音声モデルや秘密鍵は取得・同梱しません。

fontbm 0.7.1は開発用のフォント生成ツールです。配布ソースZIPへツール本体は含めません。

追加のSannyJP-RegularはNoto Sans JP Sans2.004を400ウェイトでサブセット化・改名したフォントです。SIL Open Font License 1.1に従い、`port/overlay/firmware/host/platforms/sanny/fonts/SannyJP-OFL.txt`にライセンス全文、`SannyJP-NOTICE.txt`に元フォントの著作権・帰属表示、`SOURCE.json`に固定ソースとSHA-256、`scripts/build-sanny-font.py`に生成手順を保持します。元の著作権・ライセンスに関するフォント内の名前情報も保持しています。

## Pocket World

配線とGC9A01A/CST816S/QMI8658の使い方を参照しました。公開リポジトリではルートの包括的ライセンスを確認できなかったため、Pocket-Worldのプログラムをこの配布物へコピーしていません。サンニーのタッチとIMUのドライバーは、レジスター仕様と既存実装の挙動を照合して独立に記述しました。過去の保存データ・接続設定・端末バックアップは同梱しません。

以前の`sanny-chan-v0.1.zip`はこの作業環境へ添付されていません。今回の公式コード移植には使用していません。
