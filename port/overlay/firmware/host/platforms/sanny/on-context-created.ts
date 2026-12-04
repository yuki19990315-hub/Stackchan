// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import type { StackchanAppBehavior } from 'app-behavior'
import { onContextCreated as upstreamOnContextCreated } from 'app-default-behavior/on-context-created'
import config from 'mc/config'
import Timer from 'timer'
import runAudioProbe from 'sanny/audio-probe'
import { startMicCheck } from 'sanny/mic-meter'

export const onContextCreated: NonNullable<StackchanAppBehavior['onContextCreated']> = async (robot, options) => {
  await upstreamOnContextCreated(robot, options)
  // Preserve the upstream behavior; remove actions for absent physical devices.
  for (const key of ['servoTest', 'cameraPreview', 'toggleLED']) robot.drawer.removeDrawerButton(key)
  if (config.sannyAudioDisabled) {
    for (const key of ['speakStackchan', 'playTone', 'recordPlayback']) robot.drawer.removeDrawerButton(key)
  }
  if (!config.sannyAudioDisabled) {
    // Prime both audio paths once shortly after boot. The first recording
    // after power-on used to come back with a harsh burst: the output path
    // (shared I2S clocks / amplifier) only settles after it has run once,
    // and the first capture start is unsettled as well. A silent tone plus
    // a short throwaway recording move both first-use effects to boot
    // time, where nobody is listening yet.
    Timer.set(() => {
      void (async () => {
        try {
          await robot.tone(880, 60, 0)
          await robot.record(250)
          trace('[SannyAudioPrime] done\n')
        } catch (error) {
          trace(`[SannyAudioPrime] error ${String(error)}\n`)
        }
      })()
    }, 1500)
  }
  if (config.sannyAudioProbe) {
    let busy = false
    let testLevel = 4096
    let dismissMeter: (() => void) | undefined
    const probe = (level: number) => {
      if (busy) return
      dismissMeter?.()
      busy = true
      robot.ui.closeDrawer()
      try {
        const result = runAudioProbe(level)
        trace(`[SannyAudioProbe] ${JSON.stringify(result)}\n`)
        robot.showBalloon(result.ok ? `入力 ${Math.max(result.peakLeft, result.peakRight)}` : '音声テスト失敗')
        Timer.set(() => robot.hideBalloon(), 2500)
      } catch (error) {
        trace(`[SannyAudioProbe] error ${String(error)}\n`)
      } finally { busy = false }
    }
    robot.drawer.addDrawerButton({key:'sannyAudioProbe',label:'音声テスト',icon:'play',callback:()=>probe(testLevel)})
    robot.drawer.addDrawerButton({key:'sannyMicProbe',label:'マイク確認',icon:'microphone',callback:()=>{
      if(busy) return
      dismissMeter?.()
      busy=true
      try {dismissMeter=startMicCheck(robot,()=>{busy=false})}
      catch(error){busy=false;trace(`[SannyMicMeter] setup error ${String(error)}\n`);robot.showBalloon('マイク確認失敗')}
    }})
    robot.drawer.addDrawerButton({
      key:'sannyProbeLevel',label:'テスト音量',kind:'choice',value:String(testLevel),
      options:[{value:'1024',label:'小さめ'},{value:'2048',label:'中'},{value:'4096',label:'大きめ'}],
      callback:(_target,value)=>{const next=Number(value);if([1024,2048,4096].includes(next)) testLevel=next},
    })
    const preview = () => {
      if(busy) return
      dismissMeter?.()
      robot.ui.closeDrawer()
      robot.showBalloon('文字を確認\nしています')
      Timer.set(()=>robot.hideBalloon(),6000)
    }
    robot.drawer.addDrawerButton({key:'sannyBalloonPreview',label:'吹き出し確認',callback:preview})
    if (config.sannyAudioProbeOnBoot) Timer.set(()=>probe(testLevel), 5000)
    if (config.sannyBalloonPreviewOnBoot) Timer.set(preview,2500)
  }
}
