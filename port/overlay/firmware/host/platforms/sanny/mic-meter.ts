// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import type { StackchanContext } from 'capabilities'
import Timer from 'timer'
import { startMicMeter, readMicMeter, stopMicMeter } from 'sanny/audio-probe'
import { createMicMeterView } from 'sanny/mic-meter-view'

export function startMicCheck(robot: StackchanContext, onDone: () => void) {
  let session: object | undefined
  let timer: ReturnType<typeof Timer.set> | undefined
  let dismissTimer: ReturnType<typeof Timer.set> | undefined
  let finished=false, removed=false, notified=false, tick=0
  let quietPeak=0, voicePeak=0, quietRms=0, voiceRms=0, samples=0
  const view=createMicMeterView(close)
  function notify() { if(!notified){notified=true;onDone()} }
  function release() {
    if(timer!==undefined){Timer.clear(timer);timer=undefined}
    if(session!==undefined){
      const current=session;session=undefined
      try {stopMicMeter(current)} catch(error){trace(`[SannyMicMeter] stop error ${String(error)}\n`)}
    }
    notify()
  }
  function close() {
    finished=true
    release()
    if(dismissTimer!==undefined){Timer.clear(dismissTimer);dismissTimer=undefined}
    if(!removed){removed=true;robot.ui.removeEffect(view.effect)}
  }
  function finish(error?: unknown) {
    if(finished) return
    finished=true
    release()
    if(error!==undefined) {
      view.update('確認できません',0,0,quietPeak,voicePeak)
      trace(`[SannyMicMeter] error ${String(error)}\n`)
    } else {
      view.update(samples?'タップで閉じる':'入力がありません',voicePeak,0,quietPeak,voicePeak)
      trace(`[SannyMicMeter] result ${JSON.stringify({quietPeak,voicePeak,quietRms,voiceRms,samples})}\n`)
    }
    dismissTimer=Timer.set(close,20000)
  }
  robot.ui.closeDrawer()
  robot.hideBalloon()
  robot.ui.addEffect(view.effect,'sanny-mic-meter')
  // Allow the instruction to paint before I2S setup. No audio is started at boot.
  timer=Timer.set(()=>{
    if(finished) return
    try {
      session=startMicMeter()
      timer=Timer.repeat(()=>{
        if(finished) return
        try {
          const result=readMicMeter(session)
          const peak=Math.max(result.peakLeft,result.peakRight)
          const rms=Math.max(result.rmsLeft,result.rmsRight)
          if(tick>=10 && tick<40){quietPeak=Math.max(quietPeak,peak);quietRms=Math.max(quietRms,rms);samples+=result.samples}
          if(tick>=40){voicePeak=Math.max(voicePeak,peak);voiceRms=Math.max(voiceRms,rms);samples+=result.samples}
          const status=tick<10?'準備中':tick<40?`静かに ${Math.ceil((40-tick)/10)}秒`:`声を出して ${Math.ceil((90-tick)/10)}秒`
          view.update(status,peak,rms,quietPeak,voicePeak)
          if(tick%10===0) trace(`[SannyMicMeter] ${JSON.stringify({phase:tick<10?'warmup':tick<40?'quiet':'voice',...result})}\n`)
          tick++
          if(tick>=90) finish()
        } catch(error) {finish(error)}
      },100)
    } catch(error) {finish(error)}
  },100)
  return close
}
