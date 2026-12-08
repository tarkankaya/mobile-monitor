import base64
import gzip
import unittest

from mitmproxy import http
from proxy_capture import capture_body, MAX_BINARY_BODY


class CaptureBodyTests(unittest.TestCase):
    def test_gzip_entity_is_preserved_despite_form_header(self):
        protobuf = b'\x0a\x0a\x12\x08\x12\x06_vs\xff\x00'
        compressed = gzip.compress(protobuf)
        request = http.Request.make('POST', 'https://app-analytics-services-att.com/a', b'', {
            'content-type': 'application/x-www-form-urlencoded', 'content-encoding': 'gzip'
        })
        request.raw_content = compressed
        # mitmproxy normally exposes decompressed content alongside raw_content.
        self.assertEqual(request.content, protobuf)
        saved = capture_body(request, True)
        self.assertEqual(base64.b64decode(saved['base64']), compressed)
        self.assertEqual(saved['byteLength'], len(compressed))
        self.assertFalse(saved['truncated'])

    def test_plain_protobuf_and_unknown_binary(self):
        content = b'\x0a\x08\x00\xff\xfe\x01'
        for content_type, force in [('application/x-www-form-urlencoded', True), ('application/octet-stream', False)]:
            request = http.Request.make('POST', 'https://example.test/a', content, {'content-type': content_type})
            self.assertEqual(base64.b64decode(capture_body(request, force)['base64']), content)

    def test_text_and_empty_body_remain_readable(self):
        request = http.Request.make('POST', 'https://example.test/', '{"name":"ürün"}'.encode(), {'content-type': 'application/json'})
        self.assertEqual(capture_body(request), '{"name":"ürün"}')
        self.assertEqual(capture_body(http.Response.make(204, b'')), '')

    def test_clipping_is_explicit(self):
        content = b'\x00' * (MAX_BINARY_BODY + 10)
        request = http.Request.make('POST', 'https://example.test/a', content)
        saved = capture_body(request, True)
        self.assertTrue(saved['truncated'])
        self.assertEqual(saved['byteLength'], len(content))
        self.assertEqual(saved['capturedBytes'], MAX_BINARY_BODY)
        self.assertEqual(len(base64.b64decode(saved['base64'])), MAX_BINARY_BODY)


if __name__ == '__main__':
    unittest.main()
