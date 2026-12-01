// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// No M5 power controller, amplifier, microphone, LED or servo is initialized.
export default function (done) {
  globalThis.button = {};
  done?.();
}
