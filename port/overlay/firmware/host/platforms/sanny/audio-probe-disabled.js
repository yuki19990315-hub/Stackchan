// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
export default function runAudioProbe() {
  return {ok:false, stage:'unsupported target', error:-1};
}
export function startMicMeter() { throw new Error('Microphone unavailable on this target'); }
export function readMicMeter() { return {samples:0,peakLeft:0,peakRight:0,rmsLeft:0,rmsRight:0}; }
export function stopMicMeter() {}
