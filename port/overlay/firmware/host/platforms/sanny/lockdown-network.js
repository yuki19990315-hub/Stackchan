// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// SDK 10.1.1: resolve all composed providers before freezing the device tree.
import "config/dns";
import "config/socket";
import "config/system";
import "config/serial";
import "config/ntp";
import "config/httpclient";
import "config/tls";
import "config/httpsclient";
import "config/wsclient";
import "config/wssclient";
import "config/dnssd";
import "config/httpserver";
import "sdk-lockdown/device";
