"""Run one public job search using the unchanged Pickle-Pixel Workday discovery engine."""
import io
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "upstream"))
from applypilot.discovery import workday

BOARDS = {item["id"]: item["name"] for item in json.loads((ROOT / "boards.json").read_text())}
MAX_JOBS = 20
MAX_BYTES = 256 * 1024
CANADA = re.compile(r"\b(?:canada|canadian|ontario|toronto|mississauga|markham|brampton|vaughan|scarborough|oakville|montr[eé]al|vancouver|calgary|alberta|qu[eé]bec|ottawa|waterloo)\b", re.I)


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class PublicListingTransport:
    def __init__(self, endpoint):
        self.endpoint = endpoint
        self.opener = urllib.request.build_opener(NoRedirects())

    def open(self, request, timeout):
        if request.full_url != self.endpoint or request.get_method() != "POST":
            raise ValueError("Only this employer's listing search is available")
        request.add_header("User-Agent", "ApplyPilot-Job-Discovery/0.3 (public listing search)")
        with self.opener.open(request, timeout=min(timeout, 8)) as response:
            data = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError("The employer returned too much data")
        return io.BytesIO(data)


def posting_url(board, path):
    if not isinstance(path, str) or len(path) > 1400 or not path.startswith("/job/"):
        return None
    decoded = urllib.parse.unquote(path)
    if not decoded.isprintable() or any(c in decoded for c in "\\?#%") or "//" in decoded:
        return None
    if any(part in {".", "..", ""} for part in decoded[1:].split("/")):
        return None
    return board["base_url"] + "/" + board["site_id"] + urllib.parse.quote(decoded, safe="/~-._")


def clean_text(value, limit):
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def preview(key, query, transport=PublicListingTransport):
    if key not in BOARDS or not isinstance(query, str) or not 1 <= len(query.strip()) <= 64:
        raise ValueError("Unknown employer or invalid search terms")
    registry = workday.load_employers()
    board = registry[key]
    tenant, site, base = board["tenant"], board["site_id"], board["base_url"]
    if (not re.fullmatch(r"[A-Za-z0-9_-]+", site)
            or not re.fullmatch(r"[a-z0-9-]+", tenant)
            or not re.fullmatch(r"https://" + re.escape(tenant) + r"\.wd\d+\.myworkdayjobs\.com", base)):
        raise ValueError("Invalid employer registry entry")
    endpoint = f"{base}/wday/cxs/{tenant}/{site}/jobs"
    workday._opener = transport(endpoint)
    result = workday.workday_search(board, query.strip(), limit=MAX_JOBS, offset=0)
    postings = result.get("jobPostings") if isinstance(result, dict) else None
    if not isinstance(postings, list):
        raise ValueError("The employer returned an unrecognized listing")
    jobs = []
    seen = set()
    for entry in postings[:MAX_JOBS]:
        if not isinstance(entry, dict):
            continue
        url = posting_url(board, entry.get("externalPath"))
        title = clean_text(entry.get("title"), 240)
        if not title or not url or url in seen:
            continue
        seen.add(url)
        jobs.append({"title": title, "company": board["name"], "location": clean_text(entry.get("locationsText"), 220),
                     "url": url, "postedOn": clean_text(entry.get("postedOn"), 70)})
    jobs.sort(key=lambda item: not bool(CANADA.search(item["location"])))
    total = result.get("total")
    return {"jobs": jobs, "total": total if type(total) is int and total >= 0 else len(jobs)}


if __name__ == "__main__":
    try:
        print(json.dumps(preview(sys.argv[1], sys.argv[2])))
    except urllib.error.HTTPError as exc:
        print(json.dumps({"error": f"The employer returned HTTP {exc.code}."}))
        sys.exit(1)
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        print(json.dumps({"error": "The employer search could not return a usable listing."}))
        sys.exit(1)
