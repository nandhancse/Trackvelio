"""Stage the verified Google MoveNet asset for a local Android build."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

SOURCE = "https://tfhub.dev/google/lite-model/movenet/multipose/lightning/tflite/float16/1?lite-format=tflite"
DIGEST = "d4489f89e6bd6777a8b9a1a16189832131f84ff90d82fae729e670b84d7948dd"
SIZE = 9_585_276


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Existing local copy of Google's model")
    parser.add_argument("--out", type=Path, default=Path("runtime/mobile-models/android-assets"))
    args = parser.parse_args()
    if args.input:
        data = args.input.read_bytes()
    else:
        with urlopen(SOURCE, timeout=60) as response:
            data = response.read(SIZE + 1)
    if len(data) != SIZE or data[4:8] != b"TFL3" or sha256(data).hexdigest() != DIGEST:
        parser.error("The model does not match the pinned Google artifact.")
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "pose.tflite").write_bytes(data)
    notices = args.out / "licenses"
    notices.mkdir(exist_ok=True)
    license_text = Path(__file__).with_name("MOVENET-APACHE-2.0.txt").read_bytes()
    (notices / "MoveNet-Apache-2.0.txt").write_bytes(license_text)
    (notices / "MoveNet-Notice.txt").write_text(
        f"MoveNet MultiPose Lightning FP16 v1, Google\nApache License 2.0\n{SOURCE}\n",
        encoding="utf-8",
    )
    print(args.out.resolve())


if __name__ == "__main__":
    main()
