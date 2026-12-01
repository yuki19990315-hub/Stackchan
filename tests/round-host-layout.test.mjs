import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {safeRect} from '../port/sanny/circle-layout.js';

const load = relative => JSON.parse(readFileSync(new URL('../port/overlay/'+relative, import.meta.url), 'utf8'));
test('native and simulator default faces stay inside a 12px circular margin throughout breathing', () => {
  for (const file of ['firmware/host/platforms/sanny/manifest.json', 'firmware/host/app/manifest_sanny_sim.json']) {
    const c = load(file).config;
    // Includes the entire face container, not just today's neutral-eye pixels.
    // Upstream FaceBehavior moves it up/down by six pixels during breathing.
    assert.equal(safeRect(c.faceLeft, c.faceTop-6, c.faceWidth, 120+12, 12), true, file);
    assert.equal(c.faceLeft+c.faceWidth/2, 120, 'keep mouth and face centered');
  }
  assert.equal(safeRect(20, 60-6, 200, 120+12, 12), false, 'the previous layout lacked edge margin');
});

test('all five effect bounds fit the circular display, including the angry mark', () => {
  for (const file of ['firmware/host/platforms/sanny/manifest.json', 'firmware/host/app/manifest_sanny_sim.json']) {
    const layout = load(file).config.emoticonLayout;
    assert.deepEqual(Object.keys(layout).sort(), ['angry','heart','sleepy','sweat','tear']);
    for (const [key, r] of Object.entries(layout)) {
      assert.equal(safeRect(r.left, r.top, r.width, r.height, 12), true, `${file}: ${key}`);
    }
  }
  assert.equal(safeRect(12,12,40,40,12), false, 'upstream angry mark is outside the circular corner');
});

test('balloon viewport remains inside the circle for all supported heights',()=>{
  for(const file of ['firmware/host/platforms/sanny/manifest.json','firmware/host/app/manifest_sanny_sim.json']) {
    const c=load(file).config,r=c.speechBalloonLayout;
    const width=240-r.left-r.right;
    for(let height=r.minHeight;height<=r.maxHeight;height++) {
      assert.equal(safeRect(r.left,240-r.bottom-height,width,height,12),true,`${file} ${height}`);
    }
    const multi=c.multiRowBalloonLayout;
    assert.equal(safeRect(multi.left,240-multi.bottom-multi.height,240-multi.left-multi.right,multi.height,12),true);
    assert.equal(c.sannyAudioProbeOnBoot,false,'do not start audio during the display check');
  }
});
