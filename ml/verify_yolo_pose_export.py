"""Compare a YOLO11n Pose export with its checkpoint on local test photos."""

from argparse import ArgumentParser
from pathlib import Path
from statistics import median
from time import perf_counter


def verify(checkpoint: Path, export: Path, photos: list[Path]) -> None:
    import cv2
    import numpy as np
    import torch
    from ai_edge_litert.interpreter import Interpreter
    from ultralytics import YOLO
    from ultralytics.utils.nms import non_max_suppression

    torch.set_num_threads(2)
    source = YOLO(str(checkpoint), task="pose").model.eval().fuse(verbose=False)
    mobile = Interpreter(model_path=str(export), num_threads=2)
    mobile.allocate_tensors()
    input_tensor, = mobile.get_input_details()
    output_tensor, = mobile.get_output_details()
    input_shape = tuple(map(int, input_tensor["shape"]))
    output_shape = tuple(map(int, output_tensor["shape"]))
    if len(input_shape) != 4 or input_tensor["dtype"] != np.float32:
        raise ValueError("Expected a square NHWC float32 input with three RGB channels.")
    batch, height, width, channels = input_shape
    if batch != 1 or channels != 3 or height != width:
        raise ValueError("Expected a square NHWC float32 input with three RGB channels.")
    if len(output_shape) != 3 or output_tensor["dtype"] != np.float32 or output_shape[:2] != (1, 56):
        raise ValueError("Expected a float32 [1, 56, anchors] output without built-in NMS.")
    print(f"Input {input_shape}, output {output_shape}")

    coordinates = [0, 1, 2, 3, *[5 + 3 * i + j for i in range(17) for j in (0, 1)]]
    elapsed = []
    detected = 0
    mobile.set_tensor(input_tensor["index"], np.zeros(input_shape, dtype=np.float32))
    mobile.invoke()
    for photo in photos:
        image = cv2.imread(str(photo))
        if image is None:
            raise ValueError(f"Could not decode {photo.name}.")
        h, w = image.shape[:2]
        ratio = min(width / w, height / h)
        w, h = max(1, round(w * ratio)), max(1, round(h * ratio))
        left, top = (width - w) // 2, (height - h) // 2
        padded = np.full((height, width, 3), 114, dtype=np.uint8)
        padded[top:top + h, left:left + w] = cv2.resize(image, (w, h))[:, :, ::-1]
        rgb = padded[None].astype(np.float32) / 255
        with torch.inference_mode():
            original = source(torch.from_numpy(rgb).permute(0, 3, 1, 2))[0].cpu().numpy()
        mobile.set_tensor(input_tensor["index"], rgb)
        began = perf_counter()
        mobile.invoke()
        elapsed.append((perf_counter() - began) * 1000)
        converted = mobile.get_tensor(output_tensor["index"])
        converted[:, coordinates] *= width
        if original.shape != converted.shape or not np.isfinite(converted).all():
            raise ValueError("The checkpoint and export returned incompatible predictions.")

        selected = (original[0, 4] >= 0.35) | (converted[0, 4] >= 0.35)
        if selected.any():
            error = np.abs(original[0] - converted[0])
            if error[coordinates][:, selected].max() > 3 or error[4, selected].max() > 0.02:
                raise ValueError(f"{photo.name}: export diverged from the checkpoint at confident detections.")
        counts = [len(non_max_suppression(torch.from_numpy(data.copy()), 0.35, 0.45, nc=1, max_det=12)[0])
                  for data in (original, converted)]
        if counts[0] != counts[1]:
            raise ValueError(f"{photo.name}: person counts differ after suppressing duplicate detections: {counts}.")
        detected += counts[1]
        print(f"{photo.name}: people={counts[1]}, LiteRT {elapsed[-1]:.1f} ms")
    if not detected:
        raise ValueError("Supply at least one photo with a visible person detected by the model.")
    print(f"Passed on {len(photos)} photos, median desktop LiteRT inference {median(elapsed):.1f} ms")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("export", type=Path)
    parser.add_argument("photos", nargs="+", type=Path)
    args = parser.parse_args()
    verify(args.checkpoint, args.export, args.photos)
