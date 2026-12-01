// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Fail closed even when a MOD or stored preference requests audio.
export default class DisabledAudio {
  constructor() { throw new Error("Sanny: microphone and speaker wiring is unverified; audio is disabled"); }
}
