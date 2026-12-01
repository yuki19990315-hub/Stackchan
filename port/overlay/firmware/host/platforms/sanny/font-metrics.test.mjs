import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import * as fontkit from 'fontkit';

test('Japanese font has full-em advances, required UI glyphs, and OFL provenance',async()=>{
  const file=new URL('./fonts/SannyJP-Regular.ttf',import.meta.url);
  const font=fontkit.openSync(fileURLToPath(file));
  const old=fontkit.openSync(fileURLToPath(new URL('../../modules/ui/assets/fonts/k8x12.ttf',import.meta.url)));
  for(const char of '入力確認文字表示吹き出し音声テスト大中小め') assert.ok(font.hasGlyphForCodePoint(char.codePointAt(0)),char);
  for(const char of '入力確認文字') assert.equal(font.glyphForCodePoint(char.codePointAt(0)).advanceWidth/font.unitsPerEm,1,char);
  assert.ok(old.glyphForCodePoint('入'.codePointAt(0)).advanceWidth/old.unitsPerEm<0.75);
  const metadata=JSON.parse(await readFile(new URL('./fonts/SOURCE.json',import.meta.url),'utf8'));
  assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),metadata.output_sha256);
  assert.match(await readFile(new URL('./fonts/SannyJP-OFL.txt',import.meta.url),'utf8'),/SIL OPEN FONT LICENSE/);
  const {config}=JSON.parse(await readFile(new URL('./manifest.json',import.meta.url),'utf8'));
  assert.equal(config.speechBalloonLayout.font,'SannyJP-16');
  assert.equal(config.uiFontJa,'SannyJP-16');
});
