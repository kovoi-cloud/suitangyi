"""Install the exact browser runtime used by the static distribution."""

import argparse
import hashlib
import io
import json
import tarfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1] / "web"
PACKAGE_URL = "https://registry.npmjs.org/@huggingface/transformers/-/transformers-3.8.1.tgz"
PACKAGE_SHA256 = "207714c36765b87accfd9b7b0672c3505805af97140990e0d9f8ac6e3cd5471e"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Use an existing copy of the pinned npm archive.")
    args = parser.parse_args()
    if args.archive:
        package = args.archive.read_bytes()
    else:
        with urlopen(PACKAGE_URL, timeout=60) as response:
            package = response.read()
    if hashlib.sha256(package).hexdigest() != PACKAGE_SHA256:
        raise SystemExit("The Transformers.js archive failed SHA-256 verification.")

    manifest = json.loads((ROOT / "runtime.json").read_text())
    with tarfile.open(fileobj=io.BytesIO(package), mode="r:gz") as archive:
        for entry in manifest["files"]:
            path = Path(entry["path"])
            if path.parent != Path("vendor"):
                continue
            member = archive.extractfile(f"package/dist/{path.name}")
            if member is None:
                raise SystemExit(f"Missing runtime file in the archive: {path.name}")
            with member:
                data = member.read()
            if len(data) != entry["size"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
                raise SystemExit(f"Runtime file failed verification: {path.name}")
            (ROOT / path).write_bytes(data)
    print("Verified browser runtime installed.")


if __name__ == "__main__":
    main()
