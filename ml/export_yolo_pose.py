"""Export a local YOLO pose checkpoint in a separately licensed environment."""
from argparse import ArgumentParser
from pathlib import Path


def export_flatbuffer(model, checkpoint: Path, size: int, precision: str) -> Path:
    """Write a LiteRT model with normalized pose coordinates via a static ONNX graph."""
    import numpy as np
    import onnx
    from onnx import helper, numpy_helper
    from onnx2tf import convert

    exported = Path(model.export(format="onnx", imgsz=size, opset=17, simplify=False, nms=False, device="cpu"))
    graph = onnx.load(exported)
    output, = graph.graph.output
    shape = [dim.dim_value for dim in output.type.tensor_type.shape.dim]
    if len(shape) != 3 or shape[:2] != [1, 56] or shape[2] <= 0:
        raise ValueError(f"Expected raw YOLO Pose [1, 56, anchors] output, got {shape}.")

    # Scale pixel coordinates only. Keep person and keypoint scores unchanged.
    scale = np.ones((1, 56, 1), dtype=np.float32)
    scale[0, :4, 0] = size
    scale[0, 5::3, 0] = size
    scale[0, 6::3, 0] = size
    graph.graph.initializer.append(numpy_helper.from_array(scale, "trackvelio_pose_scale"))
    graph.graph.node.append(helper.make_node("Div", [output.name, "trackvelio_pose_scale"], ["normalized_pose"]))
    output.name = "normalized_pose"
    onnx.checker.check_model(graph)
    normalized = checkpoint.with_name(f"{checkpoint.stem}-normalized.onnx")
    onnx.save(graph, normalized)

    target = checkpoint.with_name(f"{checkpoint.stem}-litert")
    convert(input_onnx_file_path=str(normalized), output_folder_path=str(target),
            tflite_backend="flatbuffer_direct", not_use_onnxsim=True, verbosity="warn")
    suffix = "float16" if precision == "fp16" else "float32"
    artifact = target / f"{normalized.stem}_{suffix}.tflite"
    if not artifact.is_file():
        raise FileNotFoundError(f"Converter did not produce {artifact}.")
    return artifact


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("--size", type=int, default=256)
    parser.add_argument("--format", choices=("fp32", "fp16", "int8"), default="fp32")
    parser.add_argument("--direct", action="store_true", help="Use the ONNX-to-LiteRT converter without TensorFlow")
    parser.add_argument("--data", type=Path, help="Authorized representative dataset YAML for INT8")
    args = parser.parse_args()
    if not args.checkpoint.is_file():
        parser.error("Use an existing local checkpoint authorized for your intended use.")
    if args.format == "int8" and (args.data is None or not args.data.is_file()):
        parser.error("Full integer quantization requires a representative dataset.")
    if args.direct and args.format == "int8":
        parser.error("Use the TensorFlow exporter with representative data for INT8.")
    if args.size < 32 or args.size % 32:
        parser.error("The input size must be divisible by 32.")

    from ultralytics import YOLO

    checkpoint = args.checkpoint.resolve()
    model = YOLO(str(checkpoint), task="pose")
    if args.direct:
        print(export_flatbuffer(model, checkpoint, args.size, args.format))
        return

    options = dict(format="tflite", imgsz=args.size, int8=args.format == "int8",
                   half=args.format == "fp16", nms=False)
    if args.data:
        options["data"] = str(args.data.resolve())
    print(model.export(**options))


if __name__ == "__main__":
    main()
