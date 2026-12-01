// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
#pragma once
#include <stdint.h>
#include <math.h>
#define SANNY_PROBE_RATE 16000
#define SANNY_PROBE_PEAK 4096 /* Hard ceiling: -18 dBFS, including runtime requests. */
#define SANNY_PROBE_TONE_FRAMES 6400
#define SANNY_PROBE_GAP_FRAMES 4800
#define SANNY_PROBE_TONES 3
#define SANNY_PROBE_TOTAL_FRAMES (SANNY_PROBE_TONES*SANNY_PROBE_TONE_FRAMES+(SANNY_PROBE_TONES-1)*SANNY_PROBE_GAP_FRAMES)
static inline int32_t sanny_probe_slot(int16_t pcm) { return (int32_t)pcm * 65536; }
static inline int16_t sanny_probe_pcm(int32_t slot) {
  int64_t v=slot;
  return (int16_t)(v>=0?v/65536:-((-v+65535)/65536));
}
static inline int16_t sanny_probe_tone(unsigned frame, unsigned peak) {
  if(peak>SANNY_PROBE_PEAK) peak=SANNY_PROBE_PEAK;
  if(frame>=SANNY_PROBE_TOTAL_FRAMES) return 0;
  unsigned period=SANNY_PROBE_TONE_FRAMES+SANNY_PROBE_GAP_FRAMES;
  unsigned index=frame/period,local=frame%period;
  if(local>=SANNY_PROBE_TONE_FRAMES) return 0;
  double hz=880,amplitude=(peak/4.0)*(1U<<index);
  double envelope=1;
  if(local<160) envelope=(double)local/160;
  if(local>=SANNY_PROBE_TONE_FRAMES-160) envelope=(double)(SANNY_PROBE_TONE_FRAMES-1-local)/160;
  return (int16_t)(amplitude*envelope*sin(6.283185307179586*hz*local/SANNY_PROBE_RATE));
}
