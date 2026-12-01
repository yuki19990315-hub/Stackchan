import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';

async function load(file,imports) {
  const context=vm.createContext({trace(){}});
  const source=await readFile(new URL(file,import.meta.url),'utf8');
  const module=new vm.SourceTextModule(stripTypeScriptTypes(source),{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(imports[name]),function(){
    for(const [key,value] of Object.entries(imports[name]))this.setExport(key,value);
  },{context}));
  await module.evaluate();return module.namespace;
}
async function setup({failStart=false,failRead=false}={}) {
  const timers=new Map(),updates=[],effects=new Set();let next=1,starts=0,reads=0,stops=0,done=0,tap;
  const makeTimer=(callback,delay,repeat=false)=>{const id=next++;timers.set(id,{callback,delay,repeat});return id};
  const api=await load('./mic-meter.ts',{
    timer:{default:{set:(callback,delay)=>makeTimer(callback,delay),repeat:(callback,delay)=>makeTimer(callback,delay,true),clear:id=>timers.delete(id)}},
    'sanny/audio-probe':{
      startMicMeter(){starts++;if(failStart)throw Error('unavailable');return {}},
      readMicMeter(){if(failRead)throw Error('read failed');const peak=reads++<40?100:2000;return {samples:1600,peakLeft:0,peakRight:peak,rmsLeft:0,rmsRight:peak/2}},
      stopMicMeter(){stops++},
    },
    'sanny/mic-meter-view':{createMicMeterView(close){tap=close;return {effect:{},update(...values){updates.push(values)}}}},
  });
  const robot={ui:{closeDrawer(){},addEffect(effect){effects.add(effect)},removeEffect(effect){effects.delete(effect)}},hideBalloon(){}};
  const close=api.startMicCheck(robot,()=>done++);
  function start(){const entry=[...timers].find(([,t])=>!t.repeat);assert.ok(entry);timers.delete(entry[0]);entry[1].callback()}
  function step(){const entry=[...timers].find(([,t])=>t.repeat);assert.ok(entry);entry[1].callback()}
  return {timers,updates,effects,close,start,step,get tap(){return tap},get stats(){return {starts,reads,stops,done}}};
}
test('live meter waits for paint, guides quiet then voice, reads right slot, and leaves results visible',async()=>{
  const s=await setup();assert.equal(s.stats.starts,0);assert.equal(s.effects.size,1);
  s.start();for(let i=0;i<90;i++)s.step();
  assert.deepEqual(s.stats,{starts:1,reads:90,stops:1,done:1});
  assert.ok(s.updates.some(u=>u[0]==='静かに 3秒'));
  assert.ok(s.updates.some(u=>u[0]==='声を出して 5秒'));
  assert.deepEqual(s.updates.at(-1),['タップで閉じる',2000,0,100,2000]);
  assert.equal(s.effects.size,1,'result remains on screen');
  assert.equal([...s.timers.values()][0].delay,20000);
  s.tap();assert.equal(s.effects.size,0);assert.equal(s.timers.size,0);assert.equal(s.stats.stops,1);
});
test('closing before start or during acquisition cancels timers and frees the bus exactly once',async()=>{
  const before=await setup();const pending=[...before.timers.values()][0];before.close();pending.callback();
  assert.deepEqual(before.stats,{starts:0,reads:0,stops:0,done:1});assert.equal(before.timers.size,0);
  const running=await setup();running.start();running.step();const queued=[...running.timers.values()][0];running.close();queued.callback();running.close();
  assert.deepEqual(running.stats,{starts:1,reads:1,stops:1,done:1});assert.equal(running.effects.size,0);
});
test('allocation or read errors leave a visible explanation and release resources',async()=>{
  for(const options of [{failStart:true},{failRead:true}]){
    const s=await setup(options);s.start();if(options.failRead)s.step();
    assert.equal(s.updates.at(-1)[0],'確認できません');assert.equal(s.effects.size,1);
    assert.equal(s.stats.done,1);assert.equal(s.stats.stops,options.failRead?1:0);
    s.close();assert.equal(s.timers.size,0);
  }
});
test('actual meter view fits the round screen and clamps its digital level bar',async()=>{
  class Widget {constructor(_data,options){Object.assign(this,options)}}
  class Skin {constructor(options){Object.assign(this,options)}}
  class Style extends Skin {}
  const api=await load('./mic-meter-view.ts',{'piu/MC':{Behavior:class{},Container:Widget,Content:Widget,Label:Widget,Skin,Style},'ui-theme':{uiFont:()=> 'SannyJP-16'}});
  const view=api.createMicMeterView(()=>{}),effect=view.effect;
  for(const x of [effect.left,effect.left+effect.width])for(const y of [effect.top,effect.top+effect.height])assert.ok(Math.hypot(x-120,y-120)<=108);
  const fill=effect.contents[2].contents[0];
  view.update('静かに 3秒',0,0,0,0);assert.equal(fill.width,0);
  view.update('声を出して 5秒',2000,1000,100,2000);assert.ok(fill.width>0&&fill.width<=112);
  view.update('大',32768,99999,0,32768);assert.equal(fill.width,112);
  assert.equal(effect.contents[3].string,'入力 32768');
});
