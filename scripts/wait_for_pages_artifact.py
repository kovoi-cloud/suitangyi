"""Wait for the just-uploaded artifact to appear in GitHub's metadata API."""
import json
import os
import time
import urllib.request
url = f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}/artifacts?per_page=100"
request = urllib.request.Request(url, headers={
    'Authorization': 'Bearer ' + os.environ['GITHUB_TOKEN'],
    'Accept': 'application/vnd.github+json',
})
for attempt in range(10):
    with urllib.request.urlopen(request, timeout=15) as response:
        artifacts = json.load(response)['artifacts']
    matches = [a for a in artifacts if a['name'] == os.environ['PAGES_ARTIFACT'] and not a['expired']]
    if len(matches) == 1:
        print('Current Pages artifact is visible; ready to deploy.')
        break
    if len(matches) > 1:
        raise SystemExit('Duplicate current-attempt Pages artifacts; refusing ambiguous deployment.')
    if attempt == 9:
        raise SystemExit('Uploaded Pages artifact did not become visible; deployment not started.')
    time.sleep(3)
