import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

class Widget {
  constructor(data={},dictionary) {this.spec=dictionary??data;this.children=[];Object.assign(this,this.spec)}
  get width(){return this._width??(240-(this.left??0)-(this.right??0))} set width(v){this._width=v}
  get height(){return this._height??0} set height(v){this._height=v}
  get coordinates(){return this.spec} set coordinates(v){this.spec=v;Object.assign(this,v)}
  add(child){this.children.push(child)} empty(){this.children=[]}
  invalidate(){}
  static template(make){return class extends Widget{constructor(options={}){super(make(options));this.behavior=new this.Behavior()}}}
}
class Style {
  constructor(data){Object.assign(this,data)}
  measure(text){const size=this.font==='SannyJP-16'?16:12;return {width:[...text].reduce((n,c)=>n+(c.charCodeAt(0)>127?size:8),0),height:size}}
}
function insideDisk(bubble) {
  const top=bubble.top??240-bubble.bottom-bubble.height;
  for(const x of [bubble.left,bubble.left+bubble.width-1]) for(const y of [top,top+bubble.height-1]) {
    assert.ok((x-119.5)**2+(y-119.5)**2<=108**2,`outside safe circle: ${x},${y}`);
  }
}
async function load(file,config) {
  const context=vm.createContext({Behavior:class{},Container:Widget,Text:Widget,Style});
  const imports={
    'mc/config':{default:config},
    'face-state':{createFaceState(){return {theme:{primary:0xffffff,secondary:0}}},toPiuColorNumber(v){return v},toPiuColorString(v){return String(v)}},
    'piu/MC':{Container:Widget,Content:Widget,Label:Widget,Text:Widget,Port:Widget,Skin:Widget,Texture:Widget,Style},
  };
  const source=await readFile(new URL('../../modules/ui/components/bubble/'+file,import.meta.url),'utf8');
  const module=new vm.SourceTextModule(stripTypeScriptTypes(source),{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(imports[name]),function(){
    for(const [key,value] of Object.entries(imports[name]))this.setExport(key,value);
  },{context}));
  await module.evaluate();return module.namespace;
}

test('actual speech balloon wraps and resizes within the circle without forcing row-label mode',async()=>{
  const {config}=JSON.parse(await readFile(new URL('./manifest.json',import.meta.url),'utf8'));
  const padY=config.speechBalloonLayout.paddingY??10;
  const minH=config.speechBalloonLayout.minHeight??44;
  const {SpeechBalloon}=await load('speech-balloon.ts',config);
  const bubble=new SpeechBalloon({text:'入力 994'});
  bubble.behavior.onDisplaying(bubble);
  assert.equal(bubble.width,144);assert.equal(bubble.height,minH);insideDisk(bubble);
  assert.ok(bubble.children.some(c=>c.string==='入力 994'),'ordinary setText must remain visible');
  bubble.behavior.setText(bubble,'長い文章を折り返して表示します。'.repeat(30));
  assert.ok(bubble.height<=160);assert.ok(bubble.height>minH);insideDisk(bubble);
  assert.equal((bubble.height-padY*2)%16,0,'cap at complete text rows');
  bubble.behavior.setText(bubble,'短い文');
  assert.equal(bubble.height,minH);insideDisk(bubble);
});

test('multirow balloon is inset, while other targets retain original speech defaults',async()=>{
  const {config}=JSON.parse(await readFile(new URL('./manifest.json',import.meta.url),'utf8'));
  const {MultiRowBalloon}=await load('multirow-balloon.ts',config);
  const multi=new MultiRowBalloon({text:'確認'});multi.behavior.onDisplaying(multi);insideDisk(multi);
  const {SpeechBalloon}=await load('speech-balloon.ts',{});
  const stock=new SpeechBalloon({text:'hello'});stock.behavior.onDisplaying(stock);
  assert.equal(stock.left,16);assert.equal(stock.right,16);assert.equal(stock.bottom,12);
});

test('capped streamed rows retain the newest lines inside the text viewport',async()=>{
  const {config}=JSON.parse(await readFile(new URL('./manifest.json',import.meta.url),'utf8'));
  const padY=config.speechBalloonLayout.paddingY??10;
  config.speechBalloonLayout.maxHeight=100;
  const {SpeechBalloon}=await load('speech-balloon.ts',config);
  const bubble=new SpeechBalloon({rows:8});bubble.behavior.onDisplaying(bubble);
  bubble.behavior.setLines(bubble,Array.from({length:8},(_,i)=>`row${i}`));
  const labels=bubble.children.filter(c=>typeof c.string==='string');
  assert.equal(labels.length,5);
  assert.equal(labels.at(-1).string,'row7');
  assert.ok(labels.at(-1).top+labels.at(-1).height<=bubble.height-padY);
  insideDisk(bubble);
});
