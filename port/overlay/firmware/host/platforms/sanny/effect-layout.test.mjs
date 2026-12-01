import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

async function factory(config) {
  const source = await readFile(new URL('../../modules/ui/components/effects/emoticon.ts', import.meta.url), 'utf8');
  class Template {
    constructor(data) { Object.assign(this, data); }
    static template(make) { return class extends Template { constructor(data) { super(make(data)); } }; }
  }
  const context = vm.createContext({Behavior: class {}, Map, Math});
  const dependencies = {
    'mc/config': {default: config},
    'effects/emoticon-pulse': {SPRITE_PULSE_FRAME_COUNT: 4, spritePulseVariantForFraction() { return 0; }},
    'face-state': {DEFAULT_FACE_PRIMARY_COLOR: 0xffffff, DEFAULT_FACE_SECONDARY_COLOR: 0, toPiuColorNumber(x) { return x; }, toPiuColorString(x) { return String(x); }},
    'piu/MC': {Container: Template, Port: Template, Texture: class {}},
  };
  const js = stripTypeScriptTypes(source);
  const module = new vm.SourceTextModule(js, {context});
  await module.link(name => new vm.SyntheticModule(Object.keys(dependencies[name]), function () {
    for (const [key,value] of Object.entries(dependencies[name])) this.setExport(key,value);
  }, {context}));
  await module.evaluate();
  return module.namespace.Emoticon;
}

test('official effect factory consumes Sanny layout and preserves explicit overrides and stock defaults', async () => {
  const {config} = JSON.parse(await readFile(new URL('./manifest.json', import.meta.url),'utf8'));
  const Emoticon = await factory(config);
  for (const [key,r] of Object.entries(config.emoticonLayout)) {
    const port = new Emoticon({key}).contents[0];
    for (const property of ['left','top','width','height']) assert.equal(port[property],r[property],key+': '+property);
  }
  assert.equal(new Emoticon({key:'angry',left:80}).contents[0].left,80);
  const StockEmoticon = await factory({});
  const stock = new StockEmoticon({key:'angry'}).contents[0];
  assert.equal(stock.left,12);
  assert.equal(stock.top,12);
  assert.equal(stock.width,40);
});
