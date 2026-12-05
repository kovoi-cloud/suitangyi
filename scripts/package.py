"""Create an HTTPS-host-ready zip; models are downloaded on device, never packaged."""
from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
root=Path(__file__).resolve().parents[1]
dest=root/'releases';dest.mkdir(exist_ok=True)
archive=dest/'耳朵开挂-静态发布包.zip'
with ZipFile(archive,'w',compression=ZIP_DEFLATED,compresslevel=6) as z:
    for path in sorted((root/'web').rglob('*')):
        # CI prepares the optional site mirror separately; keep the source zip small.
        if path.is_file() and not path.is_relative_to(root/'web/models'):z.write(path,path.relative_to(root/'web'))
    z.write(root/'THIRD_PARTY.md','THIRD_PARTY.md')
print(archive)
print(f'{archive.stat().st_size/1048576:.1f} MiB; publish the extracted contents at an HTTPS origin')
