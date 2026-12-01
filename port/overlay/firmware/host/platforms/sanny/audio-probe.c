// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Short, opt-in hardware diagnostic. No recording storage, network, or mic playback.
#include "xs.h"
#include "xsmc.h"
#include "driver/i2s_std.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "probe-dsp.h"
#include <stdlib.h>
#include <string.h>
#include <inttypes.h>

static const char *TAG="sanny-audio-probe";
static void number(xsMachine *the,const char *key,int value) {
  xsmcVars(1);
  xsmcSetInteger(xsVar(0),value);
  xsmcSet(xsResult,xsID(key),xsVar(0));
}

void xs_sanny_audio_probe(xsMachine *the) {
  int requested=xsmcArgc?xsmcToInteger(xsArg(0)):1024;
  unsigned tx_peak=requested<0?0:(requested>SANNY_PROBE_PEAK?SANNY_PROBE_PEAK:(unsigned)requested);
  i2s_chan_handle_t tx=NULL,rx=NULL;
  bool tx_on=false,rx_on=false;
  int32_t *frames=NULL;
  esp_err_t err=ESP_OK;
  const char *stage="allocate";
  uint32_t samples=0,peak[2]={0},window_peak[2]={0},nonzero[2]={0};
  uint64_t squares[2]={0};
  int64_t sum[2]={0};
  unsigned tx_frames=0;
  frames=calloc(512,sizeof(int32_t));
  if(!frames) {err=ESP_ERR_NO_MEM;goto cleanup;}
  ESP_LOGI(TAG,"begin: three quiet tones, peak=%u/32768; BCLK15 WS16 DIN17 DOUT18",tx_peak);
  i2s_chan_config_t chan=I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0,I2S_ROLE_MASTER);
  chan.auto_clear_after_cb=true;
  stage="new_channel";
  if((err=i2s_new_channel(&chan,&tx,&rx))!=ESP_OK) goto cleanup;
  i2s_std_config_t cfg={
    .clk_cfg=I2S_STD_CLK_DEFAULT_CONFIG(SANNY_PROBE_RATE),
    .slot_cfg=I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT,I2S_SLOT_MODE_STEREO),
    .gpio_cfg={.mclk=I2S_GPIO_UNUSED,.bclk=GPIO_NUM_15,.ws=GPIO_NUM_16,
      .dout=GPIO_NUM_18,.din=GPIO_NUM_17,.invert_flags={0}}
  };
  stage="init_tx";
  if((err=i2s_channel_init_std_mode(tx,&cfg))!=ESP_OK) goto cleanup;
  stage="init_rx";
  if((err=i2s_channel_init_std_mode(rx,&cfg))!=ESP_OK) goto cleanup;
  gpio_set_pull_mode(GPIO_NUM_17,GPIO_PULLDOWN_ONLY);
  stage="enable_tx";
  if((err=i2s_channel_enable(tx))!=ESP_OK) goto cleanup;
  tx_on=true;
  stage="enable_rx";
  if((err=i2s_channel_enable(rx))!=ESP_OK) goto cleanup;
  rx_on=true;
  stage="tone";
  for(unsigned frame=0;frame<SANNY_PROBE_TOTAL_FRAMES;frame+=256) {
    for(unsigned i=0;i<256;i++) {
      int16_t pcm=sanny_probe_tone(frame+i,tx_peak);
      frames[2*i]=frames[2*i+1]=sanny_probe_slot(pcm);
    }
    size_t written=0;
    err=i2s_channel_write(tx,frames,2048,&written,500);
    if(err!=ESP_OK) goto cleanup;
    if(written!=2048) {err=ESP_FAIL;goto cleanup;}
    tx_frames+=(unsigned)(written/8);
  }
  // Explicit silence plus auto-clear prevents replaying the last tone DMA buffer.
  memset(frames,0,2048);
  size_t written=0;
  stage="silence";
  err=i2s_channel_write(tx,frames,2048,&written,500);
  if(err!=ESP_OK) goto cleanup;
  if(written!=2048) {err=ESP_FAIL;goto cleanup;}
  ESP_LOGI(TAG,"tone complete; microphone level capture for 2 seconds");
  stage="microphone";
  int64_t deadline=esp_timer_get_time()+4000000;
  for(unsigned block=0;block<140;block++) {
    size_t received=0;
    err=i2s_channel_read(rx,frames,2048,&received,500);
    if(err!=ESP_OK) goto cleanup;
    if(received==0 || received%8 || esp_timer_get_time()>deadline) {err=ESP_FAIL;goto cleanup;}
    if(block<15) continue; /* Drain startup/old DMA frames, approximately 240ms. */
    for(size_t i=0;i<received/8;i++) {
      for(int side=0;side<2;side++) {
        int value=sanny_probe_pcm(frames[2*i+side]);
        uint32_t magnitude=value<0?(uint32_t)-value:(uint32_t)value;
        if(magnitude>peak[side]) peak[side]=magnitude;
        if(magnitude>window_peak[side]) window_peak[side]=magnitude;
        nonzero[side]+=(value!=0);
        sum[side]+=value;
        squares[side]+=(int64_t)value*value;
      }
      samples++;
    }
    if(block%25==14) {
      ESP_LOGI(TAG,"level left=%"PRIu32" right=%"PRIu32,window_peak[0],window_peak[1]);
      window_peak[0]=window_peak[1]=0;
    }
  }
cleanup:
  // Always silence and release both directions before returning to the official face.
  if(tx_on && frames) {
    memset(frames,0,2048);size_t ignored=0;
    i2s_channel_write(tx,frames,2048,&ignored,100);
  }
  if(rx_on) i2s_channel_disable(rx);
  if(tx_on) i2s_channel_disable(tx);
  if(rx) i2s_del_channel(rx);
  if(tx) i2s_del_channel(tx);
  free(frames);
  ESP_LOGI(TAG,"end %s error=%s frames=%u samples=%"PRIu32" peaks=%"PRIu32"/%"PRIu32,
    stage,esp_err_to_name(err),tx_frames,samples,peak[0],peak[1]);
  xsmcSetNewObject(xsResult);
  number(the,"ok",err==ESP_OK);
  number(the,"error",err);
  number(the,"txFrames",tx_frames);
  number(the,"txPeak",tx_peak);
  number(the,"samples",samples);
  number(the,"peakLeft",peak[0]);number(the,"peakRight",peak[1]);
  number(the,"nonzeroLeft",nonzero[0]);number(the,"nonzeroRight",nonzero[1]);
  number(the,"rmsLeft",samples?(int)sqrt((double)squares[0]/samples):0);
  number(the,"rmsRight",samples?(int)sqrt((double)squares[1]/samples):0);
  number(the,"meanLeft",samples?(int)(sum[0]/samples):0);
  number(the,"meanRight",samples?(int)(sum[1]/samples):0);
  xsmcVars(1);
  xsmcSetString(xsVar(0),(char *)stage);xsmcSet(xsResult,xsID("stage"),xsVar(0));
}

/* A short-lived, opt-in meter. JS polls drained DMA statistics without blocking
   the UI on a multi-second recording. Samples are never exposed or retained. */
typedef struct {
  i2s_chan_handle_t tx,rx;
  bool tx_on,rx_on;
  int32_t frames[2048];
} SannyMicMeter;

static void sanny_mic_destroy(void *data) {
  SannyMicMeter *meter=data;
  if(!meter) return;
  if(meter->rx_on) i2s_channel_disable(meter->rx);
  if(meter->tx_on) i2s_channel_disable(meter->tx);
  if(meter->rx) i2s_del_channel(meter->rx);
  if(meter->tx) i2s_del_channel(meter->tx);
  free(meter);
}

void xs_sanny_mic_start(xsMachine *the) {
  xsResult=xsNewHostObject(sanny_mic_destroy);
  SannyMicMeter *meter=calloc(1,sizeof(SannyMicMeter));
  if(!meter) xsUnknownError("microphone meter: no memory");
  xsmcSetHostData(xsResult,meter);
  esp_err_t err;
  const char *stage="allocate";
  i2s_chan_config_t chan=I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0,I2S_ROLE_MASTER);
  chan.auto_clear_after_cb=true;
  chan.dma_desc_num=8;
  chan.dma_frame_num=256;
  if((err=i2s_new_channel(&chan,&meter->tx,&meter->rx))!=ESP_OK) goto failed;
  i2s_std_config_t cfg={
    .clk_cfg=I2S_STD_CLK_DEFAULT_CONFIG(SANNY_PROBE_RATE),
    .slot_cfg=I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT,I2S_SLOT_MODE_STEREO),
    .gpio_cfg={.mclk=I2S_GPIO_UNUSED,.bclk=GPIO_NUM_15,.ws=GPIO_NUM_16,
      .dout=GPIO_NUM_18,.din=GPIO_NUM_17,.invert_flags={0}}
  };
  stage="init_tx";
  if((err=i2s_channel_init_std_mode(meter->tx,&cfg))!=ESP_OK) goto failed;
  stage="init_rx";
  if((err=i2s_channel_init_std_mode(meter->rx,&cfg))!=ESP_OK) goto failed;
  gpio_set_pull_mode(GPIO_NUM_17,GPIO_PULLDOWN_ONLY);
  stage="enable_tx";
  if((err=i2s_channel_enable(meter->tx))!=ESP_OK) goto failed;
  meter->tx_on=true;
  stage="enable_rx";
  if((err=i2s_channel_enable(meter->rx))!=ESP_OK) goto failed;
  meter->rx_on=true;
  /* The TX allocation is zeroed; auto-clear keeps shared clocks silent. */
  size_t written=0;
  stage="silence";
  if((err=i2s_channel_write(meter->tx,meter->frames,sizeof(meter->frames),&written,100))!=ESP_OK) goto failed;
  if(written!=sizeof(meter->frames)) {err=ESP_FAIL;goto failed;}
  ESP_LOGI(TAG,"meter started: silent TX, 16kHz/32bit stereo");
  return;
failed:
  xsmcSetHostData(xsResult,NULL);
  sanny_mic_destroy(meter);
  xsUnknownError("microphone meter %s: %s",stage,esp_err_to_name(err));
}

void xs_sanny_mic_read(xsMachine *the) {
  SannyMicMeter *meter=xsmcGetHostData(xsThis);
  if(!meter) xsUnknownError("microphone meter closed");
  uint32_t samples=0,peak[2]={0};
  uint64_t squares[2]={0};
  /* Drain at most the current DMA queue. timeout=0 never waits for fresh audio. */
  for(unsigned block=0;block<4;block++) {
    size_t received=0;
    esp_err_t err=i2s_channel_read(meter->rx,meter->frames,sizeof(meter->frames),&received,0);
    if(err!=ESP_OK && err!=ESP_ERR_TIMEOUT) xsUnknownError("microphone read: %s",esp_err_to_name(err));
    if(received%8) xsUnknownError("microphone frame alignment");
    for(size_t i=0;i<received/8;i++) {
      for(int side=0;side<2;side++) {
        int value=sanny_probe_pcm(meter->frames[2*i+side]);
        uint32_t magnitude=value<0?(uint32_t)-value:(uint32_t)value;
        if(magnitude>peak[side]) peak[side]=magnitude;
        squares[side]+=(int64_t)value*value;
      }
      samples++;
    }
    if(received<sizeof(meter->frames)) break;
  }
  xsmcSetNewObject(xsResult);
  number(the,"samples",samples);
  number(the,"peakLeft",peak[0]);number(the,"peakRight",peak[1]);
  number(the,"rmsLeft",samples?(int)sqrt((double)squares[0]/samples):0);
  number(the,"rmsRight",samples?(int)sqrt((double)squares[1]/samples):0);
}

void xs_sanny_mic_stop(xsMachine *the) {
  SannyMicMeter *meter=xsmcGetHostData(xsThis);
  xsmcSetHostData(xsThis,NULL);
  sanny_mic_destroy(meter);
  ESP_LOGI(TAG,"meter stopped; I2S released");
}
