import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

source=Path(__file__).resolve().parents[1]/'tools/export_current.py'
spec=importlib.util.spec_from_file_location('export_current',source)
exporter=importlib.util.module_from_spec(spec);spec.loader.exec_module(exporter)

class AdapterDeadlineTests(unittest.TestCase):
    def test_slow_policy_uses_host_deadline_instead_of_fixed_twelve_seconds(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);node=root/'slow-policy'
            node.write_text('#!/usr/bin/python3\nimport sys,time\nsys.stdin.read()\ntime.sleep(13)\nprint(\'{"from":"g8","to":"f6"}\')\n')
            node.chmod(0o755)
            module={'__file__':str(root/'adapter.py')};exec(exporter.ADAPTER,module)
            bot=module['EvolvedBot']()
            with patch.dict(os.environ,{'NRC_NODE':str(node),'NRC_MOVE_SECONDS':'30'}):
                start=time.monotonic();result=bot.move({'mode':'no-defense'})
                self.assertEqual(result,{'from':'g8','to':'f6'})
                self.assertGreaterEqual(time.monotonic()-start,12.5)
            with patch.dict(os.environ,{'NRC_NODE':str(node),'NRC_MOVE_SECONDS':'2.2'}):
                start=time.monotonic()
                with self.assertRaises(subprocess.TimeoutExpired):bot.move({'mode':'no-defense'})
                self.assertLess(time.monotonic()-start,1.5)

if __name__=='__main__':unittest.main()
