# 目が回ったときのセリフ (dizzy phrases) — 振ったとき専用の音声

振って目が回ったときに、汎用の「おしゃべり」セリフではなく
この中からランダムで1つ鳴らす専用枠。`on-context-created.ts` の
`SANNY_DIZZY_PHRASES` がファイル名とセリフの文字を対応づけている。

## セリフ一覧

| ファイル | セリフ |
|---|---|
| dizzy1.wav | 目が回る〜 |
| dizzy2.wav | ふらふらする〜 |
| dizzy3.wav | うぇ〜、気持ち悪い… |
| dizzy4.wav | 止めて〜、回ってる〜 |
| dizzy5.wav | 星が見える… |
| dizzy6.wav | 世界が回ってる〜 |

## 音声の作り方

- PCの VOICEVOX engine (192.168.0.81:50021) で合成する。speaker は 1
  (ずんだもん)。`audio_query` のあと `synthesis` に渡す JSON に
  `"outputSamplingRate": 11025` を入れること。
  **11025 Hz でないと本体が速く再生してチップマンクになる。**
- 出てきた WAV が 11025 Hz / モノラル / 16-bit であることを確認し、
  同じファイル名でここに上書きする。
- セリフを増やすときは、ファイルを足して `on-context-created.ts` の
  `SANNY_DIZZY_PHRASES` に1行足し、マニフェスト `manifest_sanny.json`
  の `data` にも1行足す (拡張子なしで書くこと)。
  `resources` には置かないこと (`resources` に置くと WAV が .maud に
  変換されて読み込みに失敗する。詳しくは phrases/README.md)。
- ファイルが無くても本体は落ちない (読み込み失敗は黙って飛ばす)。
