// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import { Behavior, Container, Content, Label, Skin, Style } from 'piu/MC'
import { uiFont } from 'ui-theme'

// Pixel geometry fits inside the 240px round screen with a 12px margin.
export function createMicMeterView(onClose: () => void) {
  const labelStyle = new Style({font:uiFont(),color:'white',horizontal:'center',vertical:'middle'})
  const label = (top: number, string: string) => new Label(null,{left:4,right:4,top,height:22,string,style:labelStyle})
  const title = label(4,'マイク確認')
  const phase = label(28,'準備中')
  const value = label(76,'入力 0')
  const quiet = label(100,'静か —')
  const voice = label(124,'声 —')
  const fill = new Content(null,{left:0,top:0,bottom:0,width:0,skin:new Skin({fill:'#48d89c'})})
  const track = new Container(null,{left:16,right:16,top:58,height:12,clip:true,skin:new Skin({fill:'#333333'}),contents:[fill]})
  const effect = new Container(null,{
    left:48,top:42,width:144,height:156,clip:true,active:true,
    skin:new Skin({fill:'black',stroke:'white',borders:{left:1,right:1,top:1,bottom:1}}),
    contents:[title,phase,track,value,quiet,voice],
    Behavior:class extends Behavior { onTouchEnded(){onClose()} },
  })
  return {
    effect,
    update(status: string, peak: number, rms: number, quietPeak: number, voicePeak: number) {
      phase.string=status
      value.string=`入力 ${peak}`
      quiet.string=`静か ${quietPeak}`
      voice.string=`声 ${voicePeak}`
      // Logarithmic display only; these are digital levels, not measured dB SPL.
      const fraction=rms>0?Math.max(0,Math.min(1,(20*Math.log(rms/32768)/Math.LN10+72)/72)):0
      fill.width=Math.round(112*fraction)
    },
  }
}
