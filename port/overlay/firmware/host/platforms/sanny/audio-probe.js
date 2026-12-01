// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
export default function runAudioProbe(level=1024) {
  return native('xs_sanny_audio_probe').call(this, level);
}
export function startMicMeter() { return native('xs_sanny_mic_start').call(this); }
export function readMicMeter(session) { return native('xs_sanny_mic_read').call(session); }
export function stopMicMeter(session) { return native('xs_sanny_mic_stop').call(session); }
