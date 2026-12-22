"""The container start script writes values into JavaScript and nginx config: bad ones must not get in."""
from pathlib import Path
import json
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

    def test_every_other_value_is_checked_too(self):
        for name, value in [('MODULO_OIDC_CLIENT_ID', 'a"b'), ('MODULO_OIDC_AUDIENCE', 'a b'),
                            ('MODULO_OIDC_LOGOUT_URL', 'javascript:alert(1)'), ('MODULO_OIDC_LOGOUT_URL', 'https://a.example/";x')]:
            result = subprocess.run(['sh', str(SCRIPT)], env={**os.environ, name: value}, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(f'Invalid {name}', result.stderr)

    def test_page_and_other_clients_get_the_same_values_and_only_the_origin_reaches_the_policy(self):
        settings = {'MODULO_OIDC_ISSUER': 'https://modulo.example/sso', 'MODULO_OIDC_AUDIENCE': 'modulo-api',
                    'MODULO_OIDC_LOGOUT_URL': 'https://modulo.example/sso/logout?rd=https://modulo.example/'}
        with tempfile.TemporaryDirectory() as directory:
            script = SCRIPT.read_text().replace('/usr/share/nginx/html', directory).replace('/etc/nginx/conf.d', directory)
            subprocess.run(['sh', '-c', script], env={**os.environ, **settings}, check=True)
            self.assertEqual((Path(directory) / 'modulo-oidc-origin.inc').read_text(), 'set $modulo_oidc_origin "https://modulo.example";\n')
            published = (Path(directory) / 'runtime-config.json').read_text().strip()
            self.assertEqual(json.loads(published), {'oidcIssuer': settings['MODULO_OIDC_ISSUER'], 'oidcClientId': 'modulo-frontend',
                             'oidcAudience': 'modulo-api', 'oidcLogoutUrl': settings['MODULO_OIDC_LOGOUT_URL']})
            self.assertEqual((Path(directory) / 'runtime-config.js').read_text(), f'window.__MODULO_CONFIG__ = {published};\n')


if __name__ == '__main__':
    unittest.main()
