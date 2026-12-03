"""Prepare a pinned, verified model mirror for Pages; weights stay out of Git."""
import argparse,concurrent.futures,hashlib,json,shutil,time,urllib.request
from pathlib import Path

root=Path(__file__).resolve().parents[1]

def valid(path,entry):
    if not path.is_file() or path.stat().st_size!=entry['size']: return False
    digest=hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''): digest.update(block)
    return digest.hexdigest()==entry['sha256']

def prepare(entry,source_root=None):
    relative=Path(entry['path'].removeprefix('./'))
    if relative.parts[0]!='models' or '..' in relative.parts: raise ValueError('Invalid model path')
    dest=root/'web'/relative
    if valid(dest,entry): return
    dest.parent.mkdir(parents=True,exist_ok=True)
    temp=dest.with_suffix(dest.suffix+'.part')
    try:
        if source_root:
            shutil.copyfile(source_root/relative,temp)
        else:
            for attempt in range(3):
                try:
                    with urllib.request.urlopen(entry['url'],timeout=60) as response,temp.open('wb') as output:
                        shutil.copyfileobj(response,output,1024*1024)
                    if not valid(temp,entry): raise ValueError('Model size or SHA-256 mismatch')
                    break
                except Exception:
                    if attempt==2: raise
                    time.sleep(1+attempt)
        if not valid(temp,entry): raise ValueError(f"Model verification failed: {relative}")
        temp.replace(dest)
        print(f'Verified {relative}',flush=True)
    finally:
        temp.unlink(missing_ok=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-root',type=Path,help='Use already downloaded development files instead of network')
    args=parser.parse_args()
    files=json.loads((root/'web/models.json').read_text())['files']
    assert all(f.get('sha256') and len(f['sha256'])==64 for f in files),'Every mirrored file needs a fixed hash'
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda e:prepare(e,args.source_root),files))
    print(f'{len(files)} model files verified; {sum(f["size"] for f in files)/1048576:.1f} MiB')
