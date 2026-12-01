#include <assert.h>
#include <limits.h>
#include <stdlib.h>
#include "probe-dsp.h"
int main(void) {
  assert(sanny_probe_pcm(INT32_MIN)==-32768);
  assert(sanny_probe_pcm(INT32_MAX)==32767);
  for(int i=-32768;i<=32767;i++) assert(sanny_probe_pcm(sanny_probe_slot((int16_t)i))==i);
  const unsigned requests[]={0,1024,2048,4096,65535};
  for(unsigned r=0;r<sizeof(requests)/sizeof(requests[0]);r++) {
    unsigned requested=requests[r],limit=requested>4096?4096:requested;
    int peak=0,nonzero=0;
    for(unsigned i=0;i<SANNY_PROBE_TOTAL_FRAMES+16000;i++) {
      int sample=sanny_probe_tone(i,requested);
      unsigned magnitude=(unsigned)abs(sample);
      assert(magnitude<=limit);
      unsigned local=i%(SANNY_PROBE_TONE_FRAMES+SANNY_PROBE_GAP_FRAMES);
      unsigned index=i/(SANNY_PROBE_TONE_FRAMES+SANNY_PROBE_GAP_FRAMES);
      if(i<SANNY_PROBE_TOTAL_FRAMES) {
        assert(magnitude<=(limit/4)*(1U<<index));
        if(local>=SANNY_PROBE_TONE_FRAMES) assert(sample==0);
        if(local==0 || local==SANNY_PROBE_TONE_FRAMES-1) assert(sample==0);
      }
      if((int)magnitude>peak) peak=(int)magnitude;
      nonzero+=(sample!=0);
      if(i>=SANNY_PROBE_TOTAL_FRAMES) assert(sample==0);
    }
    assert(sanny_probe_tone(0,requested)==0);
    assert(sanny_probe_tone(SANNY_PROBE_TOTAL_FRAMES-1,requested)==0);
    if(limit) assert(peak>=(int)limit-10 && nonzero>17000);
    else assert(peak==0 && nonzero==0);
  }
  return 0;
}
