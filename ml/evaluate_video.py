"""Evaluate local pose models and save optional overlays and per-frame records."""
from argparse import ArgumentParser
from pathlib import Path
from time import perf_counter_ns
import hashlib
import json
import statistics

import cv2
import numpy as np


def elapsed_ms(start):
    return (perf_counter_ns() - start) / 1_000_000


class MoveNet:
    def __init__(self, weights, image_size, threads):
        from ai_edge_litert.interpreter import Interpreter

        self.engine = Interpreter(model_path=str(weights), num_threads=threads)
        initial = self.engine.get_input_details()[0]
        shape = [1, image_size, image_size, 3]
        if list(initial["shape"]) != shape:
            self.engine.resize_tensor_input(initial["index"], shape, strict=True)
        self.engine.allocate_tensors()
        self.input = self.engine.get_input_details()[0]
        self.output = self.engine.get_output_details()[0]
        if tuple(self.input["shape"]) != tuple(shape) or self.input["dtype"] != np.uint8:
            raise ValueError(f"Unsupported MoveNet input {self.input['shape']} {self.input['dtype']}")
        if list(self.output["shape"])[-1] != 56 or self.output["dtype"] != np.float32:
            raise ValueError(f"Unsupported MoveNet output {self.output['shape']} {self.output['dtype']}")
        self.size = image_size

    def predict(self, bgr, confidence):
        h, w = bgr.shape[:2]
        started = perf_counter_ns()
        scale = min(self.size / w, self.size / h)
        new_w, new_h = max(1, round(w * scale)), max(1, round(h * scale))
        left, top = (self.size - new_w) // 2, (self.size - new_h) // 2
        rgb = np.zeros((1, self.size, self.size, 3), dtype=np.uint8)
        resized = cv2.resize(bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
        rgb[0, top:top + new_h, left:left + new_w] = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)
        self.engine.set_tensor(self.input["index"], rgb)
        preprocess = elapsed_ms(started)
        started = perf_counter_ns()
        self.engine.invoke()
        model = elapsed_ms(started)
        started = perf_counter_ns()

        def x(raw):
            return min(1.0, max(0.0, (float(raw) * self.size - left) / new_w))

        def y(raw):
            return min(1.0, max(0.0, (float(raw) * self.size - top) / new_h))

        people = []
        for row in self.engine.get_tensor(self.output["index"])[0]:
            if row[55] >= confidence:
                people.append({"box": [x(row[52]), y(row[51]), x(row[54]), y(row[53])],
                               "score": float(row[55]),
                               "keypoints": [[x(px), y(py), float(score)]
                                             for py, px, score in row[:51].reshape(17, 3)]})
        return people, (preprocess, model, elapsed_ms(started))


class Yolo:
    def __init__(self, weights, image_size, device, threads):
        import torch
        from ultralytics import YOLO

        torch.set_num_threads(threads)
        self.engine = YOLO(str(weights), task="pose")
        self.size = image_size
        self.device = device

    def predict(self, bgr, confidence):
        result, = self.engine.predict(bgr, imgsz=self.size, conf=confidence, device=self.device,
                                      rect=False, verbose=False)
        boxes = result.boxes.xyxyn.cpu().numpy()
        box_scores = result.boxes.conf.cpu().numpy()
        points = result.keypoints.xyn.cpu().numpy()
        scores = result.keypoints.conf.cpu().numpy()
        people = [{"box": box.tolist(), "score": float(score),
                   "keypoints": np.column_stack((landmarks, certainty)).tolist()}
                  for box, score, landmarks, certainty in zip(boxes, box_scores, points, scores, strict=True)]
        return people, tuple(result.speed[name] for name in ("preprocess", "inference", "postprocess"))


def draw(frame, people):
    height, width = frame.shape[:2]
    for person in people:
        x1, y1, x2, y2 = person["box"]
        cv2.rectangle(frame, (int(x1 * width), int(y1 * height)), (int(x2 * width), int(y2 * height)),
                      (255, 255, 255), 2)
        for x, y, confidence in person["keypoints"]:
            if confidence >= 0.3:
                cv2.circle(frame, (int(x * width), int(y * height)), 3, (255, 255, 255), -1)
    return frame


def summary(values):
    sorted_values = sorted(values)
    return {"median_ms": round(statistics.median(values), 2),
            "p95_ms": round(sorted_values[int(0.95 * (len(values) - 1))], 2)}


def box_iou(left, right):
    x1 = max(left[0], right[0])
    y1 = max(left[1], right[1])
    x2 = min(left[2], right[2])
    y2 = min(left[3], right[3])
    overlap = max(0, x2 - x1) * max(0, y2 - y1)
    if not overlap:
        return 0.0
    area = lambda box: (box[2] - box[0]) * (box[3] - box[1])
    return overlap / (area(left) + area(right) - overlap)


def score_annotations(records, truth):
    annotated_frames = 0
    matches = missed = false_positives = missing_points = 0
    torso_errors = []
    for record in records:
        expected = truth.get(record["frame"])
        if expected is None:
            continue
        annotated_frames += 1
        actual = record["people"]
        ranked = sorted(((box_iou(label["box"], detection["box"]), i, j)
                         for i, label in enumerate(expected) for j, detection in enumerate(actual)), reverse=True)
        matched_labels, matched_detections = set(), set()
        for iou, i, j in ranked:
            if iou < 0.5:
                break
            if i in matched_labels or j in matched_detections:
                continue
            matched_labels.add(i)
            matched_detections.add(j)
            label, detection = expected[i], actual[j]
            for index in (5, 6, 11, 12):
                point = label["keypoints"][index]
                if point is None:
                    continue
                x, y, confidence = detection["keypoints"][index]
                if confidence < 0.3:
                    missing_points += 1
                else:
                    torso_errors.append(float(np.hypot(x - point[0], y - point[1])))
        matches += len(matched_labels)
        missed += len(expected) - len(matched_labels)
        false_positives += len(actual) - len(matched_detections)
    if not annotated_frames:
        raise ValueError("The supplied annotations do not overlap the sampled frames.")
    return {"annotated_frames": annotated_frames, "matched_people": matches, "missed_people": missed,
            "false_positives": false_positives, "matched_torso_points": len(torso_errors),
            "missing_matched_torso_points": missing_points,
            "median_torso_error_normalized": statistics.median(torso_errors) if torso_errors else None}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("weights", type=Path)
    parser.add_argument("--engine", choices=("movenet", "yolo"), default="movenet")
    parser.add_argument("--size", type=int, default=256)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--limit", type=int, default=120)
    parser.add_argument("--stride", type=int, default=1)
    parser.add_argument("--confidence", type=float, default=0.35)
    parser.add_argument("--records", type=Path)
    parser.add_argument("--overlay", type=Path)
    parser.add_argument("--annotations", type=Path)
    args = parser.parse_args()
    if not args.video.is_file() or not args.weights.is_file():
        parser.error("Pass an authorized video and an existing local model file.")
    if args.size < 32 or args.size % 32 or min(args.threads, args.stride, args.limit) < 1:
        parser.error("Use a positive thread count, stride and limit, and a size divisible by 32.")
    if not 0 <= args.confidence <= 1:
        parser.error("Confidence must be between zero and one.")
    cv2.setNumThreads(1)
    engine = MoveNet(args.weights, args.size, args.threads) if args.engine == "movenet" else (
        Yolo(args.weights, args.size, args.device, args.threads))
    cap = cv2.VideoCapture(str(args.video))
    if not cap.isOpened():
        raise ValueError("Could not open the video.")
    reported_fps = cap.get(cv2.CAP_PROP_FPS)
    fps = reported_fps if 1 <= reported_fps <= 240 else None
    writer = None
    records = []
    timings = []
    frame_count = 0
    try:
        while len(records) < args.limit:
            ok, frame = cap.read()
            if not ok:
                break
            frame_count += 1
            if (frame_count - 1) % args.stride:
                continue
            captured_ms = cap.get(cv2.CAP_PROP_POS_MSEC)
            if not records:
                engine.predict(frame, args.confidence)
            people, timing = engine.predict(frame, args.confidence)
            timings.append(timing)
            records.append({"frame": frame_count - 1, "video_position_ms": captured_ms if captured_ms >= 0 else None,
                            "people": people})
            if args.overlay:
                if writer is None:
                    writer = cv2.VideoWriter(str(args.overlay), cv2.VideoWriter_fourcc(*"mp4v"),
                                             (fps or 30) / args.stride, (frame.shape[1], frame.shape[0]))
                    if not writer.isOpened():
                        raise ValueError("Could not open the requested overlay output.")
                writer.write(draw(frame, people))
    finally:
        cap.release()
        if writer is not None:
            writer.release()
    if not records:
        raise ValueError("The video did not provide decodable frames.")
    if args.records:
        args.records.write_text("\n".join(json.dumps(frame) for frame in records) + "\n", encoding="utf-8")
    pre, model, post = zip(*timings, strict=True)
    report = {
        "engine": args.engine, "model_bytes": args.weights.stat().st_size,
        "sha256": hashlib.sha256(args.weights.read_bytes()).hexdigest(), "input_size": args.size,
        "frames": len(records), "reported_video_fps": reported_fps, "stride": args.stride,
        "with_detections": sum(bool(row["people"]) for row in records),
        "with_multiple_detections": sum(len(row["people"]) > 1 for row in records),
        "preprocess": summary(pre), "inference": summary(model), "postprocess": summary(post),
    }
    if args.annotations:
        annotations = [json.loads(line) for line in args.annotations.read_text(encoding="utf-8").splitlines()
                       if line.strip()]
        truth = {row["frame"]: row["people"] for row in annotations}
        if len(truth) != len(annotations):
            raise ValueError("Each annotated frame must appear once.")
        report["accuracy"] = score_annotations(records, truth)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
