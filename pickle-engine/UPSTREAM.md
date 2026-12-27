# Pickle-Pixel job discovery

The unmodified files under `upstream/` are from [Pickle-Pixel/ApplyPilot v0.3.0](https://github.com/Pickle-Pixel/ApplyPilot/tree/89a87dfcd4867b184532bb0bbb478a5ee07bfc9d). The included [upstream license](upstream/LICENSE) is AGPL-3.0-only. The package content came from `src/applypilot/`. The Python source and employer registry retain their original bytes.

The local preview entry point calls the upstream `load_employers` and `workday_search` functions. For one selected board, its transport permits one public Workday job-list search endpoint, uses a descriptive user agent, rejects redirects and limits response size. The returned positions are public postings from one page. Employer totals cover all locations and Canada matches from that page are displayed first. The local launch path uses system Python 3.11+ and PyYAML. The Python process receives search terms and an employer key. It does not load a user profile.

Run the isolated tests with `/usr/bin/python3 -I -B pickle-engine/test_preview.py`.


## Additional public Ashby sources

Cohere and Docker use the [public Ashby Job Postings API](https://developers.ashbyhq.com/docs/public-job-posting-api) through the host application's existing reader. These two sources are an add-on. The pinned Pickle-Pixel Workday reader continues to handle the eight original employers. No profile or search terms are sent to Ashby. The preview filters the published posting titles locally, displays up to 20 matches, and includes Canadian locations first. The DevOps search also includes related infrastructure, platform and site reliability titles.
