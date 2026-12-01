import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import flash_backup as backup


class BackupTest(unittest.TestCase):
    def test_identical_complete_backups_verify_but_corruption_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory)/'a', Path(directory)/'b'
            data = bytes(range(256)) * (backup.FLASH_SIZE // 256)
            first.write_bytes(data)
            second.write_bytes(data)
            self.assertEqual(backup.verify_pair(first, second), backup.digest(first))
            with second.open('r+b') as target:
                target.write(b'changed')
            with self.assertRaisesRegex(ValueError, 'differ'):
                backup.verify_pair(first, second)

    def test_short_and_erased_dumps_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            a, b = Path(directory)/'a', Path(directory)/'b'
            a.write_bytes(b'partial'); b.write_bytes(b'partial')
            with self.assertRaisesRegex(ValueError, 'exactly'):
                backup.verify_pair(a, b)
            a.write_bytes(b'\xff' * backup.FLASH_SIZE)
            b.write_bytes(b'\xff' * backup.FLASH_SIZE)
            with self.assertRaisesRegex(ValueError, 'no usable'):
                backup.verify_pair(a, b)

    def test_security_and_wrong_device_refuse_before_flash_operation(self):
        disabled = 'Secure Boot: Disabled\nFlash Encryption: Disabled'
        with patch.object(backup, 'esptool', side_effect=[disabled, 'MAC: aa:bb:cc:dd:ee:ff']):
            self.assertEqual(backup.identity('unused', 'AA:BB:CC:DD:EE:FF'), 'aa:bb:cc:dd:ee:ff')
        with patch.object(backup, 'esptool', return_value='Flash Encryption: Enabled') as runner:
            with self.assertRaisesRegex(ValueError, 'Security state'):
                backup.identity('unused', 'aa:bb:cc:dd:ee:ff')
            self.assertEqual(runner.call_count, 1)
        with patch.object(backup, 'esptool', side_effect=[disabled, 'MAC: 00:00:00:00:00:00']):
            with self.assertRaisesRegex(ValueError, 'does not match'):
                backup.identity('unused', 'aa:bb:cc:dd:ee:ff')


if __name__ == '__main__':
    unittest.main()
