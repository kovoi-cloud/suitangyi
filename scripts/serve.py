"""Desktop-only preview. An iPhone needs an HTTPS static host, not this HTTP server."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import argparse
import functools

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--port',type=int,default=8765)
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]/'web'
class Handler(SimpleHTTPRequestHandler):
    extensions_map={**SimpleHTTPRequestHandler.extensions_map,'.mjs':'text/javascript','.wasm':'application/wasm','.webmanifest':'application/manifest+json'}
    def end_headers(self):
        self.send_header('Cache-Control','no-cache')
        super().end_headers()
print(f'Desktop preview: http://localhost:{args.port} (phone installation requires HTTPS)',flush=True)
ThreadingHTTPServer(('127.0.0.1',args.port),functools.partial(Handler,directory=str(root))).serve_forever()
