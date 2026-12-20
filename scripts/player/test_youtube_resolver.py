"""Offline regression checks. Run with python3 scripts/player/test_youtube_resolver.py."""
import socket
import unittest
from unittest.mock import Mock, patch

import youtube_resolver as resolver

ID = "oDVLnouh-mA"


class ResolveTests(unittest.TestCase):
    def setUp(self):
        self.ydl = Mock()
        self.ydl.extract_info.return_value = {
            "id": ID, "automatic_captions": {"fr": []}, "subtitles": {"es": []},
        }
        self.info = dict(url="https://test.googlevideo.com/audio", vcodec="none",
                         acodec="mp4a.40.2", format_id="140", protocol="https")
        self.ydl.process_ie_result.return_value = self.info

    def test_audio(self):
        result = resolver.resolve(self.ydl, ID)
        self.assertEqual(result["url"], self.info["url"])
        self.ydl.process_ie_result.assert_called_once_with({"id": ID}, download=False)

    def test_untrusted_input(self):
        self.assertIsNone(resolver.resolve(self.ydl, "https://example.org"))
        self.ydl.extract_info.assert_not_called()

    def test_fallback(self):
        for key, value in (("vcodec", "avc1"), ("format_id", "18"),
                           ("url", "https://test.googlevideo.com.example.org/video"),
                           ("protocol", "m3u8")):
            with patch.dict(self.info, {key: value}):
                self.assertIsNone(resolver.resolve(self.ydl, ID))

    def test_live(self):
        self.ydl.extract_info.return_value["live_status"] = "is_live"
        self.assertIsNone(resolver.resolve(self.ydl, ID))

    def test_ipc_failure_then_success(self):
        server = Mock(ydl=self.ydl)
        self.ydl.extract_info.side_effect = [ValueError(), {"id": ID}]
        for expected in [b"null", b"googlevideo.com"]:
            client, peer = socket.socketpair()
            with client, peer:
                client.settimeout(2)
                client.sendall((ID + "\n").encode())
                resolver.Handler(peer, None, server)
                self.assertIn(expected, client.recv(4096))


if __name__ == "__main__":
    unittest.main()
