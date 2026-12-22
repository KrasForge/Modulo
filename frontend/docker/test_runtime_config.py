"""The container start script writes values into JavaScript and nginx config: bad ones must not get in."""
from pathlib import Path
import os
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('40-runtime-config.sh')


class RuntimeConfigTests(unittest.TestCase):
    def test_invalid_runtime_configuration_is_rejected_before_writing(self):
        for issuer in ['https://example.invalid\nmalicious', 'https://example.invalid";alert(1)', 'javascript:alert(1)']:
            result = subprocess.run(['sh', str(SCRIPT)], env={**os.environ, 'MODULO_OIDC_ISSUER': issuer}, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Invalid MODULO_OIDC_ISSUER', result.stderr)

    def test_only_the_issuer_origin_reaches_the_content_security_policy(self):
        with tempfile.TemporaryDirectory() as directory:
            script = SCRIPT.read_text().replace('/usr/share/nginx/html', directory).replace('/etc/nginx/conf.d', directory)
            subprocess.run(['sh', '-c', script], env={**os.environ, 'MODULO_OIDC_ISSUER': 'http://localhost:8180/realms/modulo'}, check=True)
            self.assertEqual((Path(directory) / 'modulo-oidc-origin.inc').read_text(), 'set $modulo_oidc_origin "http://localhost:8180";\n')
            self.assertIn('"oidcIssuer":"http://localhost:8180/realms/modulo"', (Path(directory) / 'runtime-config.js').read_text())


if __name__ == '__main__':
    unittest.main()
