import io
import json
from pathlib import Path
import sys
import unittest
import urllib.request
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from applypilot.discovery import workday


class SearchTests(unittest.TestCase):
    def test_real_upstream_search_only(self):
        requests = []

        class FixtureTransport:
            def __init__(self, endpoint):
                self.endpoint = endpoint

            def open(self, req, timeout):
                requests.append((req.full_url, req.get_method(), json.loads(req.data), timeout))
                self.assert_endpoint(req)
                return io.BytesIO(json.dumps({"total": 42, "jobPostings": [
                    {"title": "SRE", "externalPath": "/job/New-York/SRE_R1", "locationsText": "New York, NY"},
                    {"title": "Platform", "externalPath": "/job/Toronto/Platform_R2", "locationsText": "Toronto, Canada"},
                    {"title": "Repeated", "externalPath": "/job/Toronto/Platform_R2"},
                    {"title": "Other host", "externalPath": "//outside.example/job/42"},
                    {"title": "Traversal", "externalPath": "/job/%2e%2e/apply"},
                    {"title": "Escaped", "externalPath": "/job/x%5c%5coutside.example"},
                    {"title": "Query", "externalPath": "/job/x%3Fy=1"}]}).encode())

            def assert_endpoint(self, req):
                assert req.full_url == self.endpoint

        with patch.object(workday, "get_connection", side_effect=AssertionError), \
                patch.object(workday, "init_db", side_effect=AssertionError):
            result = preview.preview("td", "DevOps", transport=FixtureTransport)
        self.assertEqual(requests, [("https://td.wd3.myworkdayjobs.com/wday/cxs/td/TD_Bank_Careers/jobs", "POST",
                                    {"appliedFacets": {}, "limit": 20, "offset": 0, "searchText": "DevOps"}, 30)])
        self.assertEqual(result["total"], 42)
        self.assertEqual([j["title"] for j in result["jobs"]], ["Platform", "SRE"])
        self.assertEqual(result["jobs"][0]["url"], "https://td.wd3.myworkdayjobs.com/TD_Bank_Careers/job/Toronto/Platform_R2")

    def test_network_boundaries(self):
        url = "https://td.wd3.myworkdayjobs.com/wday/cxs/td/TD_Bank_Careers/jobs"
        transport = preview.PublicListingTransport(url)
        with patch.object(transport.opener, "open", return_value=io.BytesIO(b"x" * (preview.MAX_BYTES + 1))) as call:
            with self.assertRaises(ValueError):
                transport.open(urllib.request.Request("https://example.com", method="POST"), 30)
            with self.assertRaises(ValueError):
                transport.open(urllib.request.Request(url), 30)
            call.assert_not_called()
            req = urllib.request.Request(url, method="POST")
            with self.assertRaisesRegex(ValueError, "too much"):
                transport.open(req, 30)
            call.assert_called_once_with(req, timeout=8)
        self.assertIsNone(preview.NoRedirects().redirect_request(None, None, 302, "", {}, "https://example.com"))
        with self.assertRaisesRegex(ValueError, "Unknown employer"):
            preview.preview("https://example.com", "DevOps")
        self.assertEqual(set(preview.BOARDS) - set(workday.load_employers()), set())


if __name__ == "__main__":
    unittest.main()
