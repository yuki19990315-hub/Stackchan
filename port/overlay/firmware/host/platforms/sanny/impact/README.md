# ぶつけたときのセリフ (impact phrases) — 衝撃リアクションの音声

本体をぶつけた (加速度スパイクを検出した) ときに、ぶつけた方向の
画面端に💥マークを出しながら、この中からランダムで1つ鳴らす専用枠。
`on-context-created.ts` の `SANNY_IMPACT_PHRASES` がファイル名と
セリフの文字を対応づけている。検出の仕組みはファーム側の
imu.ts (SANNY_IMPACT_*) を見ること。

## セリフ一覧

| ファイル | セリフ |
|---|---|
| impact1.wav | いてっ！ |
| impact2.wav | いたたた… |
| impact3.wav | うわっ！ |
| impact4.wav | ぶつけたぁ… |
| impact5.wav | いてっ！何するんだよォ |

## 音声の作り方

- PCの VOICEVOX engine (192.168.0.81:50021) で合成する。speaker は 1
  (ずんだもん)。`audio_query` のあと `synthesis` に渡す JSON に
  `"outputSamplingRate": 11025` を入れること。
  **11025 Hz でないと本体が速く再生してチップマンクになる。**
- 出てきた WAV が 11025 Hz / モノラル / 16-bit であることを確認し、
  同じファイル名でここに上書きする。
- セリフを増やすときは、ファイルを足して `on-context-created.ts` の
  `SANNY_IMPACT_PHRASES` に1行足し、マニフェスト `manifest_sanny.json`
  の `data` にも1行足す (拡張子なしで書くこと)。
  `resources` には置かないこと (`resources` に置くと WAV が .maud に
  変換されて読み込みに失敗する。詳しくは phrases/README.md)。
- ファイルが無くても本体は落ちない (読み込み失敗は黙って飛ばす)。
