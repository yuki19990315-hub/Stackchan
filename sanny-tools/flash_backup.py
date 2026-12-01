"""Explicit, opt-in full-flash backup/restore. Never called by the build.

Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
Requires esptool 5.x. Put the board in ROM download mode manually first.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

FLASH_SIZE = 16 * 1024 * 1024


def digest(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as source:
        for data in iter(lambda: source.read(1024 * 1024), b''):
            h.update(data)
    return h.hexdigest()


def verify_pair(first, second):
    first, second = Path(first), Path(second)
    if first.stat().st_size != FLASH_SIZE or second.stat().st_size != FLASH_SIZE:
        raise ValueError('Both dumps must be exactly 16777216 bytes')
    sha = digest(first)
    if sha != digest(second):
        raise ValueError('The two independently read dumps differ')
    for fill in (b'\x00', b'\xff'):
        if sha == hashlib.sha256(fill * FLASH_SIZE).hexdigest():
            raise ValueError('Dump contains no usable firmware data')
    return sha


def esptool(port, *args):
    command = [sys.executable, '-m', 'esptool', '--chip', 'esp32s3', '--port', port,
               '--baud', '460800', '--before', 'default-reset', '--after', 'no-reset', *args]
    result = subprocess.run(command, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout + result.stderr


def identity(port, expected_mac):
    security = esptool(port, 'get-security-info')
    if 'Secure Boot: Disabled' not in security or 'Flash Encryption: Disabled' not in security:
        raise ValueError('Security state is not supported for raw backup/restore; stop here')
    info = esptool(port, 'read-mac')
    match = re.search(r'MAC:\s*([0-9a-fA-F:]{17})', info)
    if not match or match.group(1).lower() != expected_mac.lower():
        raise ValueError('Connected chip MAC does not match the explicitly supplied device')
    return match.group(1).lower()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    verify = commands.add_parser('verify', help='Offline only; no serial connection')
    verify.add_argument('first', type=Path)
    verify.add_argument('second', type=Path)
    for name in ('backup', 'restore'):
        command = commands.add_parser(name)
        command.add_argument('--port', required=True)
        command.add_argument('--expected-mac', required=True)
        command.add_argument('--directory', required=True, type=Path)
        if name == 'restore':
            command.add_argument('--confirm-restore', required=True, choices=['RESTORE-THIS-SANNY'])
    args = parser.parse_args()
    if args.command == 'verify':
        print(verify_pair(args.first, args.second))
        return
    directory = args.directory.resolve()
    first, second = directory / 'flash-a.bin', directory / 'flash-b.bin'
    metadata = directory / 'backup.json'
    if args.command == 'backup':
        # Fail before opening a port when output could overwrite an earlier backup.
        directory.mkdir(parents=True, exist_ok=False)
        mac = identity(args.port, args.expected_mac)
        flash = esptool(args.port, 'flash-id')
        if not re.search(r'Detected flash size:\s*16MB\b', flash):
            raise ValueError('Expected 16MB flash was not detected; stop here')
        esptool(args.port, 'read-flash', '0', hex(FLASH_SIZE), str(first))
        esptool(args.port, 'read-flash', '0', hex(FLASH_SIZE), str(second))
        sha = verify_pair(first, second)
        metadata.write_text(json.dumps({
            'chip': 'esp32s3', 'mac': mac, 'bytes': FLASH_SIZE, 'sha256': sha,
            'utc': datetime.now(timezone.utc).isoformat(),
            'files': ['flash-a.bin', 'flash-b.bin'],
            'security': 'secure boot and flash encryption disabled',
        }, indent=2), encoding='utf-8')
        print(f'Backup verified: {sha}')
    else:
        saved = json.loads(metadata.read_text(encoding='utf-8'))
        sha = verify_pair(first, second)
        if saved.get('sha256') != sha or saved.get('bytes') != FLASH_SIZE or saved.get('chip') != 'esp32s3':
            raise ValueError('Backup metadata or contents do not match')
        if saved.get('mac') != args.expected_mac.lower():
            raise ValueError('Backup belongs to a different chip')
        identity(args.port, args.expected_mac)
        esptool(args.port, 'write-flash', '0', str(first))
        esptool(args.port, 'verify-flash', '0', str(first))
        print('Flash write and byte verification completed. Reset manually; then verify the original application and saves.')


if __name__ == '__main__':
    main()
