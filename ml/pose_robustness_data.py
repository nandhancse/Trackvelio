"""Select licensed COCO keypoint images and prepare a reproducible stress trial."""
from argparse import ArgumentParser
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
from time import sleep
from zipfile import ZipFile

import cv2
import numpy as np
import requests


CONDITIONS = ("clean", "sensor_noise", "face_blur", "motion_blur", "foreground_object", "combined")
TORSO = (5, 6, 11, 12)
FLIP_INDEX = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15]
COCO_BASE = "https://s3.amazonaws.com/images.cocodataset.org"
ACTION = re.compile(r"\b(?:runners?|running|sprint\w*|race|racing|athlet\w*|soccer|tennis|basketball|baseball|football)\b", re.I)
SPECTATORS = re.compile(r"\b(?:crowd|spectators?|fans|bleachers|stadium|audience)\b", re.I)


def read_image(root, row):
    path = root / row["image"]
    image = cv2.imread(str(path))
    if image is None:
        raise ValueError(f"Cannot decode {path}")
    if (image.shape[1], image.shape[0]) != (row["width"], row["height"]):
        image = cv2.imread(str(path), cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
        if image is None or (image.shape[1], image.shape[0]) != (row["width"], row["height"]):
            raise ValueError(f"Image dimensions differ from the labels for {path}")
    return image


def corrupt(image, people, condition, seed):
    """Return the stressed photo and pixels hidden by a synthetic foreground object."""
    if condition not in CONDITIONS:
        raise ValueError(f"Unknown condition {condition}")
    image = image.copy()
    height, width = image.shape[:2]
    hidden = np.zeros((height, width), dtype=np.uint8)
    rng = np.random.default_rng(seed)
    if condition in {"face_blur", "combined"}:
        for person in people:
            points = [point for point in person["keypoints"][:5] if point[2] == 2]
            if not points and not person.get("head"):
                continue
            x0, y0, x1, y1 = person["box"]
            if points:
                xs, ys = zip(*[(x, y) for x, y, _ in points])
                padding_x, padding_y = (x1 - x0) * 0.13, (y1 - y0) * 0.07
                head = (min(xs) - padding_x, min(ys) - padding_y, max(xs) + padding_x, max(ys) + padding_y)
            else:
                head = person["head"]
            left, top, right, bottom = np.clip(np.asarray(head) * [width, height, width, height],
                                              [0, 0, 0, 0], [width, height, width, height]).astype(int)
            crop = image[top:bottom, left:right]
            if crop.size:
                sigma = max(2.5, min(crop.shape[:2]) * 0.24)
                image[top:bottom, left:right] = cv2.GaussianBlur(crop, (0, 0), sigma)
    if condition in {"motion_blur", "combined"}:
        length = max(5, int(min(width, height) / 44) | 1)
        kernel = np.zeros((length, length), dtype=np.float32)
        kernel[length // 2, :] = 1 / length
        image = cv2.filter2D(image, -1, kernel)
    if condition in {"foreground_object", "combined"} and people:
        box = max(people, key=lambda p: (p["box"][2] - p["box"][0]) * (p["box"][3] - p["box"][1]))["box"]
        x0, y0, x1, y1 = (np.asarray(box) * [width, height, width, height]).astype(int)
        span = max(6, x1 - x0)
        if seed % 2:
            center = int(x0 + span * rng.uniform(0.32, 0.7))
            radius = max(3, int(span * 0.14))
            corners = [(center - radius, 0), (center + radius, 0),
                       (center + radius + 4, height), (center - radius - 4, height)]
        else:
            center = int(y0 + (y1 - y0) * rng.uniform(0.33, 0.64))
            radius = max(3, int((y1 - y0) * 0.10))
            corners = [(max(0, x0 - span), center - radius), (min(width, x1 + span), center - radius + 4),
                       (min(width, x1 + span), center + radius + 4), (max(0, x0 - span), center + radius)]
        polygon = np.asarray(corners, dtype=np.int32)
        cv2.fillConvexPoly(hidden, polygon, 1)
        color = (72, 87, 99) if seed % 2 else (176, 182, 187)
        cv2.fillConvexPoly(image, polygon, color)
        cv2.polylines(image, [polygon], True, tuple(c // 2 for c in color), 2)
    if condition in {"sensor_noise", "combined"}:
        noise = rng.normal(0, 17 if condition == "sensor_noise" else 13, (height, width, 1))
        image = np.clip(image.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    return image, hidden


def is_hidden(mask, x, y):
    height, width = mask.shape
    return bool(mask[min(height - 1, int(y * height)), min(width - 1, int(x * width))])


def coco_rows(archive, split):
    data = json.loads(archive.read(f"annotations/person_keypoints_{split}2017.json"))
    captions = json.loads(archive.read(f"annotations/captions_{split}2017.json"))
    people, descriptions = defaultdict(list), defaultdict(list)
    for annotation in data["annotations"]:
        people[annotation["image_id"]].append(annotation)
    for caption in captions["annotations"]:
        descriptions[caption["image_id"]].append(caption["caption"])
    for image in data["images"]:
        key = image["id"]
        annotations = people[key]
        # Restrict to Creative Commons licences permitting derivatives and commercial use.
        if image["license"] not in {4, 5} or not 1 <= len(annotations) <= 12 or any(p["iscrowd"] for p in annotations):
            continue
        if not any(p["num_keypoints"] >= 4 and p["area"] >= 2500 for p in annotations):
            continue
        width, height = image["width"], image["height"]
        labels = []
        for p in annotations:
            x, y, w, h = p["bbox"]
            box = np.clip([x / width, y / height, (x + w) / width, (y + h) / height], 0, 1).tolist()
            if box[2] <= box[0] or box[3] <= box[1]:
                continue
            points = []
            for px, py, visible in np.asarray(p["keypoints"]).reshape(17, 3):
                if visible and 0 <= px <= width and 0 <= py <= height:
                    points.append([float(px / width), float(py / height), int(visible)])
                else:
                    points.append([0, 0, 0])
            labels.append({"box": box, "keypoints": points})
        if not labels:
            continue
        description = " ".join(descriptions[key])
        tags = []
        if ACTION.search(description):
            tags.append("sports_action")
        if SPECTATORS.search(description):
            tags.append("spectator_caption")
        if len(labels) >= 4:
            tags.append("crowded")
        if any(p["keypoints"][index][2] == 1 for p in labels for index in TORSO):
            tags.append("naturally_occluded")
        yield {
            "id": key, "image": f"original/{split}2017/{key:012}.jpg", "width": width, "height": height,
            "source": image.get("flickr_url") or image["coco_url"], "license": image["license"],
            "tags": tags, "people": labels,
        }


def sample(rows, count, seed):
    rng = np.random.default_rng(seed)
    rows = [rows[i] for i in rng.permutation(len(rows))]
    selected = {}
    for tag, limit in [("spectator_caption", count // 10), ("sports_action", count // 3),
                       ("crowded", count // 4), ("naturally_occluded", count // 6)]:
        candidates = (row for row in rows if row["id"] not in selected and tag in row["tags"])
        for _, row in zip(range(limit), candidates):
            selected[row["id"]] = row
    for row in rows:
        if len(selected) == count:
            break
        selected.setdefault(row["id"], row)
    if len(selected) != count:
        raise ValueError(f"Requested {count} eligible images, found {len(selected)}")
    return list(selected.values())


def download(root, row):
    path = root / row["image"]
    if path.is_file():
        read_image(root, row)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    url = f"{COCO_BASE}/{path.parent.name}/{path.name}"
    for attempt in range(4):
        try:
            response = requests.get(url, timeout=(10, 26))
            response.raise_for_status()
            image = cv2.imdecode(np.frombuffer(response.content, dtype=np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                raise ValueError(f"Invalid JPEG from {url}")
            temporary = path.with_suffix(".part")
            temporary.write_bytes(response.content)
            temporary.replace(path)
            read_image(root, row)
            return
        except requests.RequestException:
            if attempt == 3:
                raise
            sleep(attempt + 1)


def write_yolo(root, rows, split):
    images, labels = (root / "yolo" / folder / split for folder in ("images", "labels"))
    images.mkdir(parents=True, exist_ok=True)
    labels.mkdir(parents=True, exist_ok=True)
    written = []
    for i, row in enumerate(rows):
        image = read_image(root, row)
        ratio = min(1, 800 / max(image.shape[:2]))
        if ratio < 1:
            image = cv2.resize(image, None, fx=ratio, fy=ratio, interpolation=cv2.INTER_AREA)
        for condition in ("clean", CONDITIONS[1 + i % (len(CONDITIONS) - 1)]):
            transformed, hidden = corrupt(image, row["people"], condition, row["id"])
            name = f"{row['id']:012}-{condition}"
            path = images / f"{name}.jpg"
            if not cv2.imwrite(str(path), transformed, [cv2.IMWRITE_JPEG_QUALITY, 94]):
                raise OSError(f"Cannot write training image {name}")
            written.append(path.resolve().as_posix())
            values = []
            for person in row["people"]:
                left, top, right, bottom = person["box"]
                fields = [(left + right) / 2, (top + bottom) / 2, right - left, bottom - top]
                for x, y, visibility in person["keypoints"]:
                    fields.extend((x, y, 1 if visibility and is_hidden(hidden, x, y) else visibility))
                values.append("0 " + " ".join(f"{v:.6g}" for v in fields))
            (labels / f"{name}.txt").write_text("\n".join(values) + "\n", encoding="utf-8")
    (root / "yolo" / f"{split}.txt").write_text("\n".join(written) + "\n", encoding="utf-8")


def prepare(annotations, root, train_count, validation_count, test_count):
    cv2.setNumThreads(1)
    root.mkdir(parents=True, exist_ok=True)
    with ZipFile(annotations) as archive:
        train_source = list(coco_rows(archive, "train"))
        training = sample(train_source, train_count, 22111)
        train_ids = {row["id"] for row in training}
        validation = sample([row for row in train_source if row["id"] not in train_ids], validation_count, 22112)
        testing = sample(list(coco_rows(archive, "val")), test_count, 22113)
    learning_ids = train_ids.union(row["id"] for row in validation)
    if learning_ids.intersection(row["id"] for row in testing):
        raise ValueError("An image occurs in both the fine-tuning data and final test")
    for split, rows in [("train", training), ("val", validation), ("test", testing)]:
        with ThreadPoolExecutor(max_workers=8) as pool:
            for i, _ in enumerate(pool.map(lambda row: download(root, row), rows), 1):
                if i % 40 == 0 or i == len(rows):
                    print(f"{split}: {i}/{len(rows)} source photographs ready", flush=True)
        (root / f"{split}.json").write_text(json.dumps(rows), encoding="utf-8")
        if split != "test":
            write_yolo(root, rows, split)
    config = {"path": (root / "yolo").resolve().as_posix(), "train": "train.txt", "val": "val.txt",
              "names": {0: "person"}, "kpt_shape": [17, 3], "flip_idx": FLIP_INDEX}
    (root / "data.yaml").write_text(json.dumps(config, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("annotations", type=Path)
    parser.add_argument("root", type=Path)
    parser.add_argument("--train", type=int, default=240)
    parser.add_argument("--validation", type=int, default=48)
    parser.add_argument("--test", type=int, default=160)
    args = parser.parse_args()
    if min(args.train, args.validation, args.test) <= 0:
        parser.error("Each split must contain at least one image.")
    prepare(args.annotations, args.root, args.train, args.validation, args.test)
