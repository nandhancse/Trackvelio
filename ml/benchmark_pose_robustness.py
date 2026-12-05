"""Compare Android-format pose models on identical labeled photos and stresses."""
from argparse import ArgumentParser
from collections import defaultdict
import csv
import hashlib
import json
from pathlib import Path
from time import perf_counter_ns

from ai_edge_litert.interpreter import Interpreter
import cv2
import numpy as np

from evaluate_video import box_iou, summary
from pose_robustness_data import CONDITIONS, TORSO, corrupt, is_hidden, read_image


class AndroidPose:
    def __init__(self, model):
        self.engine = Interpreter(model_path=str(model), num_threads=2)
        self.engine.allocate_tensors()
        self.input, = self.engine.get_input_details()
        self.output, = self.engine.get_output_details()
        if tuple(self.input["shape"]) != (1, 320, 320, 3) or self.input["dtype"] != np.float32:
            raise ValueError(f"Expected the Android FP32 input contract in {model}")
        if tuple(self.output["shape"]) != (1, 56, 2100) or self.output["dtype"] != np.float32:
            raise ValueError(f"Expected the Android FP32 output contract in {model}")
        self.engine.set_tensor(self.input["index"], np.zeros((1, 320, 320, 3), dtype=np.float32))
        self.engine.invoke()

    def predict(self, image, thresholds):
        height, width = image.shape[:2]
        scale = min(320.0 / width, 320.0 / height)
        w, h = max(1, int(width * scale + 0.5)), max(1, int(height * scale + 0.5))
        left, top = (320 - w) // 2, (320 - h) // 2
        rgb = np.full((1, 320, 320, 3), 114, dtype=np.uint8)
        rgb[0, top:top + h, left:left + w] = cv2.resize(image, (w, h), interpolation=cv2.INTER_LINEAR)[:, :, ::-1]
        self.engine.set_tensor(self.input["index"], rgb.astype(np.float32) / 255)
        started = perf_counter_ns()
        self.engine.invoke()
        millis = (perf_counter_ns() - started) / 1e6
        tensor = self.engine.get_tensor(self.output["index"])[0]
        detections = [decode(tensor, left, top, w, h, threshold) for threshold in thresholds]
        return detections, millis


def decode(tensor, left, top, width, height, confidence=0.35):
    # Mirror YoloPose.kt, including NMS after mapping boxes to the original image.
    def project(point, offset, span):
        return max(0.0, min(1.0, (float(point) * 320 - offset) / span))

    scores = tensor[4]
    anchors = np.flatnonzero((scores >= confidence) & (scores <= 1))
    kept = []
    for index in sorted(anchors, key=lambda idx: -scores[idx]):
        row = tensor[:, index]
        x, y, w, h = row[:4]
        if not np.isfinite(row).all() or w <= 0 or h <= 0:
            continue
        box = (project(x - w / 2, left, width), project(y - h / 2, top, height),
               project(x + w / 2, left, width), project(y + h / 2, top, height))
        if box[0] >= box[2] or box[1] >= box[3] or any(box_iou(box, prior["box"]) > 0.45 for prior in kept):
            continue
        keypoints = [(project(px, left, width), project(py, top, height), float(score))
                     for px, py, score in row[5:].reshape(17, 3)]
        kept.append({"box": box, "keypoints": keypoints})
        if len(kept) == 12:
            break
    return kept


def score(labels, predictions, hidden):
    ranked = sorted(((box_iou(label["box"], prediction["box"]), i, j)
                     for i, label in enumerate(labels) for j, prediction in enumerate(predictions)), reverse=True)
    matched, used = {}, set()
    for overlap, i, j in ranked:
        if overlap < 0.5:
            break
        if i not in matched and j not in used:
            matched[i] = j
            used.add(j)
    good_points, visible_points = 0, 0
    height, width = hidden.shape
    for i, label in enumerate(labels):
        left, top, right, bottom = label["box"]
        tolerance = 0.1 * np.hypot((right - left) * width, (bottom - top) * height)
        for index in TORSO:
            x, y, visibility = label["keypoints"][index]
            if visibility != 2 or is_hidden(hidden, x, y):
                continue
            visible_points += 1
            if i in matched:
                px, py, confidence = predictions[matched[i]]["keypoints"][index]
                if confidence >= 0.35 and np.hypot((x - px) * width, (y - py) * height) <= tolerance:
                    good_points += 1
    return {"matched": len(matched), "missed": len(labels) - len(matched),
            "unmatched_predictions": len(predictions) - len(used), "correct_torso_points": good_points,
            "visible_torso_points": visible_points}


def aggregate(records):
    counts = {key: sum(row[key] for row in records) for key in (
        "matched", "missed", "unmatched_predictions", "correct_torso_points", "visible_torso_points")}

    def percent(numerator, denominator):
        return round(100 * numerator / denominator, 2) if denominator else None

    return {"cases": len(records), "modified_cases": sum(row["modified"] for row in records), **counts,
            "recall_pct": percent(counts["matched"], counts["matched"] + counts["missed"]),
            "precision_pct": percent(counts["matched"], counts["matched"] + counts["unmatched_predictions"]),
            "visible_torso_success_pct": percent(counts["correct_torso_points"], counts["visible_torso_points"]),
            **summary([row["inference_ms"] for row in records])}


def run(root, manifest, models, output, thresholds):
    cv2.setNumThreads(1)
    images = json.loads(manifest.read_text(encoding="utf-8"))
    if not images or len({row["id"] for row in images}) != len(images):
        raise ValueError("The test manifest must have distinct, non-empty sample IDs")
    runner_only = all(row.get("scope") == "runners_only" for row in images)
    engines = {name: AndroidPose(path) for name, path in models.items()}
    buckets = defaultdict(list)
    for i, row in enumerate(images, 1):
        image = read_image(root, row)
        for condition in CONDITIONS:
            stressed, hidden = corrupt(image, row["people"], condition, int(row["id"]))
            modified = bool(np.any(stressed != image))
            for name, engine in engines.items():
                (predictions,), millis = engine.predict(stressed, [thresholds.get(name, 0.35)])
                record = {**score(row["people"], predictions, hidden), "inference_ms": millis,
                          "modified": modified}
                buckets[name, "all", condition].append(record)
                buckets[name, "all", "all"].append(record)
                for tag in row["tags"]:
                    buckets[name, tag, condition].append(record)
                    buckets[name, tag, "all"].append(record)
        if i % 20 == 0 or i == len(images):
            print(f"Evaluated {i}/{len(images)} source images across {len(CONDITIONS)} conditions", flush=True)
    results = []
    for (model, scene, condition), records in sorted(buckets.items()):
        metrics = aggregate(records)
        if runner_only:
            # People outside the manually labeled race group can be valid spectator detections.
            metrics["precision_pct"] = None
        results.append({"model": model, "scene": scene, "condition": condition, **metrics})
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.with_suffix(".csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=list(results[0]))
        writer.writeheader()
        writer.writerows(results)
    report = {"scope": "runners_only" if runner_only else "annotated_people",
              "unique_source_images": len(images), "cases_per_model": len(images) * len(CONDITIONS),
              "artifacts": {name: {"file": path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                                  "minimum_confidence": thresholds.get(name, 0.35)}
                            for name, path in models.items()},
              "metrics": results}
    output.with_suffix(".json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", nargs=2, action="append", required=True, metavar=("NAME", "LITERT_FILE"))
    parser.add_argument("--confidence", nargs=2, action="append", default=[], metavar=("NAME", "SCORE"))
    args = parser.parse_args()
    models = {name: Path(path) for name, path in args.model}
    if len(models) != len(args.model):
        parser.error("Use a unique name for each model")
    thresholds = {name: float(value) for name, value in args.confidence}
    if any(name not in models or not 0 < value < 1 for name, value in thresholds.items()):
        parser.error("Confidence overrides must name a loaded model and use a score between 0 and 1.")
    run(args.root, args.manifest, models, args.output, thresholds)
