"""Export a local YOLO pose checkpoint in a separately licensed environment."""
from argparse import ArgumentParser
from pathlib import Path


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("--size", type=int, default=256)
    parser.add_argument("--format", choices=("fp32", "fp16", "int8"), default="fp32")
    parser.add_argument("--data", type=Path, help="Authorized representative dataset YAML for INT8")
    args = parser.parse_args()
    if not args.checkpoint.is_file():
        parser.error("Use an existing local checkpoint authorized for your intended use.")
    if args.format == "int8" and (args.data is None or not args.data.is_file()):
        parser.error("Full integer quantization requires a representative dataset.")
    if args.size < 32 or args.size % 32:
        parser.error("The input size must be divisible by 32.")

    from ultralytics import YOLO

    options = dict(format="tflite", imgsz=args.size, int8=args.format == "int8",
                   half=args.format == "fp16", nms=False)
    if args.data:
        options["data"] = str(args.data.resolve())
    print(YOLO(str(args.checkpoint.resolve()), task="pose").export(**options))


if __name__ == "__main__":
    main()
