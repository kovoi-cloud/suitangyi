"""Check the deployable static bundle without installing any Python dependencies."""
import json,re,hashlib
from pathlib import Path
root=Path(__file__).resolve().parents[1]/'web'
shell=(root/'sw.js').read_text()
names=re.findall(r"'\./([^']*)'",shell.split('self.addEventListener')[0])
for name in names:
    path=root/(name or 'index.html')
    assert path.is_file(), f'Missing service-worker asset: {name}'
for entry in json.loads((root/'runtime.json').read_text())['files']:
    data=(root/entry['path']).read_bytes()
    assert len(data)==entry['size'],entry['path']
    assert hashlib.sha256(data).hexdigest()==entry['sha256'],entry['path']
for path in root.glob('*.mjs'):
    for relative in re.findall(r"(?:from\s*|import\s*)['\"](\.[^'\"]+)['\"]",path.read_text()):
        assert (path.parent/relative).is_file(), f'{path.name}: {relative}'
assert 'env.allowRemoteModels = false' in (root/'inference-worker.mjs').read_text()
for entry in json.loads((root/'models.json').read_text())['files']:
    assert re.fullmatch('[0-9a-f]{64}',entry['sha256']),entry['path']
    if (root/'models').exists():
        path=root/entry['path']
        assert path.stat().st_size==entry['size'],entry['path']
        digest=hashlib.sha256()
        with path.open('rb') as stream:
            for block in iter(lambda:stream.read(1024*1024),b''): digest.update(block)
        assert digest.hexdigest()==entry['sha256'],entry['path']
html=(root/'index.html').read_text()
ids=re.findall(r'\bid="([^"]+)"',html)
assert len(ids)==len(set(ids)), 'Duplicate HTML control IDs'
references=set(re.findall(r"\$\('([^']+)'\)",(root/'app.mjs').read_text()))
assert references<=set(ids), f'Missing UI controls: {references-set(ids)}'
print('Static bundle, offline shell, imports and runtime SHA-256 checks passed.')
