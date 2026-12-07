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
    'headers':{default:class Headers{}},
    'Resource':{default:class Resource{}},
    'effects/emoticon':{Emoticon:class Emoticon{}},
    'face-state':{Emotion:{NEUTRAL:0,ANGRY:1,SAD:2,HAPPY:3,SLEEPY:4,DOUBTFUL:5,COLD:6,HOT:7},setFaceDizzy(){},setFaceDroop(){}},
    'app-controller':{setFaceTouchHandler(){},setFaceSwipeHandler(){}},
    'sanny/data-transfer':{createDataTransfer(){return {toggleServer(){},togglePhotoFace(){},playMusic(){}}}},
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

test('probe config exposes only the balloon preview; audio and mic test buttons are gone',async()=>{
  const s=await setup(true);
  assert.equal(s.upstreamCalls,1);
  assert.deepEqual([...s.actions.keys()],['sannyBalloonPreview']);
  assert.equal(s.timers.length,0,'no boot diagnostic is scheduled');
  assert.equal(s.levels.length,0,'the audio probe never runs');
  assert.equal(s.micCalls,0,'the mic meter never starts');
  s.actions.get('sannyBalloonPreview').callback();
  assert.equal(s.balloons.at(-1),'文字を確認\nしています');
  assert.equal(s.levels.length,0,'balloon preview must not start tone playback');
  assert.equal(s.micCalls,0,'balloon preview must not start the mic meter');
  assert.equal(s.timers.at(-1).delay,6000,'preview hides the balloon again');
});

test('disabled probe has no diagnostic UI or scheduled work',async()=>{
  const s=await setup(false);
  assert.equal(s.actions.size,0);
  assert.equal(s.timers.length,0);
  assert.equal(s.levels.length,0);
  assert.equal(s.micCalls,0);
  assert.equal(s.upstreamCalls,1);
});
