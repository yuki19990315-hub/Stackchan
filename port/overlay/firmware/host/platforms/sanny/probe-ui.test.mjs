import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

async function setup(enabled, onBoot=enabled) {
  const actions=new Map(),timers=[],levels=[],balloons=[],removed=[];
  let upstreamCalls=0,micCalls=0;
  const config={sannyAudioProbe:enabled,sannyAudioProbeOnBoot:onBoot,sannyAudioDisabled:true};
  const context=vm.createContext({trace(){}});
  const imports={
    'app-default-behavior/on-context-created':{onContextCreated(){upstreamCalls++}},
    'mc/config':{default:config},
    'timer':{default:{set(callback,delay){timers.push({callback,delay})}}},
    'sanny/audio-probe':{default(level){levels.push(level);return {ok:1,peakLeft:0,peakRight:994}}},
    'sanny/mic-meter':{startMicCheck(robot,done){micCalls++;done();return ()=>{}}},
  };
  const source=await readFile(new URL('./on-context-created.ts',import.meta.url),'utf8');
  const module=new vm.SourceTextModule(stripTypeScriptTypes(source),{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(imports[name]),function(){
    for(const [key,value] of Object.entries(imports[name]))this.setExport(key,value);
  },{context}));
  await module.evaluate();
  const robot={
    drawer:{addDrawerButton(item){actions.set(item.key,item)},removeDrawerButton(key){removed.push(key)}},
    ui:{closeDrawer(){}},showBalloon(value){balloons.push(value)},hideBalloon(){},
  };
  await module.namespace.onContextCreated(robot,{});
  return {actions,timers,levels,balloons,removed,robot,upstreamCalls,get micCalls(){return micCalls}};
}

test('probe UI keeps upstream setup, uses selected levels, accepts right-channel input, and supports mute',async()=>{
  const s=await setup(true);
  assert.equal(s.upstreamCalls,1);
  s.timers.find(t=>t.delay===5000).callback({timerId:5});
  assert.equal(s.levels.at(-1),4096);
  assert.equal(s.balloons.at(-1),'入力 994');
  const volume=s.actions.get('sannyProbeLevel');
  volume.callback(s.robot,'2048');
  s.actions.get('sannyAudioProbe').callback(s.robot);
  assert.equal(s.levels.at(-1),2048);
  volume.callback(s.robot,'32767');
  s.actions.get('sannyAudioProbe').callback(s.robot);
  assert.equal(s.levels.at(-1),2048,'reject unknown UI levels');
  s.actions.get('sannyMicProbe').callback(s.robot);
  assert.equal(s.micCalls,1,'microphone action starts the live meter');
  assert.equal(s.levels.length,3,'microphone action must not start tone playback');
});

test('disabled probe has no diagnostic UI, scheduled probe, or native call',async()=>{
  const s=await setup(false);
  assert.equal(s.actions.size,0);
  assert.equal(s.timers.length,0);
  assert.equal(s.levels.length,0);
  assert.equal(s.upstreamCalls,1);
});

test('manual-only diagnostic does not start I2S or tones at boot and has silent balloon preview',async()=>{
  const s=await setup(true,false);
  assert.equal(s.timers.length,0);
  s.actions.get('sannyBalloonPreview').callback();
  assert.equal(s.levels.length,0);
  assert.equal(s.balloons.at(-1),'文字を確認\nしています');
});
