# Model evaluation

MoveNet MultiPose Lightning FP16 v1 is the initial Android diagnostic asset. Google publishes the model under Apache 2.0. It occupies 9,585,276 bytes. Its LiteRT file exposes a dynamic uint8 RGB input and a float32 [1, 6, 56] output. Each output row has 17 COCO points, a box and a person score. The evaluator checks tensor metadata, letterboxes the input and maps detections back to the original image. [Model publisher](https://www.kaggle.com/models/google/movenet) · [Google model card](https://storage.googleapis.com/movenet/MoveNet.MultiPose%20Model%20Card.pdf)

## Run evaluation

From the repository root, create an isolated Python environment and pass licensed local footage.

```powershell
py -3.12 -m venv runtime/model-eval
.\runtime\model-eval\Scripts\python.exe -m pip install -r ml/requirements.txt
py -3.12 ml/prepare_movenet.py
.\runtime\model-eval\Scripts\python.exe ml/evaluate_video.py runtime/match.webm runtime/mobile-models/android-assets/pose.tflite --size 256 --stride 4 --limit 120 --records runtime/poses.jsonl --overlay runtime/poses.mp4
```

The overlay marks estimated points and bounding boxes. The JSONL records the decoded frame position and unmodified numeric predictions. Some containers report incorrect nominal FPS through OpenCV. Check presentation timestamps with the source video before timing evaluation. Retain the source clip's license and attribution for any shared derivative.

Run `node ml/evaluate_tracks.mjs runtime/poses.jsonl --boundary=x1,y1,x2,y2,approachX,approachY` with normalized image coordinates confirmed on the clip. It runs the same tracker and torso-boundary test with recorded inference output. Each candidate includes an interpolation bracket and the closer evidence frame. On the 120-frame hurdles smoke sample with a test boundary, it tracked detections in 14 frames and produced three temporary track IDs and zero crossing candidates. This check exercises replay and timestamp ordering.

## Measured on the development laptop

Two LiteRT CPU threads with the XNNPACK delegate, confidence threshold 0.35 and one warm-up invocation. The computer has integrated AMD graphics. Each row uses 120 sampled frames. The table reports model inference only. The script also reports resizing and decoding separately.

| Footage | Input | Frames with a detection | Frames with multiple detections | Median inference | p95 inference |
| --- | --- | --- | --- | --- | --- |
| Runners, stride 4 | 256×256 | 6 / 120 | 0 / 120 | 48.37 ms | 69.35 ms |
| Runners, stride 4 | 320×320 | 34 / 120 | 15 / 120 | 72.12 ms | 126.27 ms |
| 100 metres hurdles, stride 5 | 256×256 | 38 / 120 | 8 / 120 | 66.25 ms | 97.74 ms |

The samples lack ground-truth labels, so these are frame-level detection counts and latency measurements. Increasing the resolution detected people in more sampled frames on the first clip and raised inference latency. The final selection requires finish-line recordings with labeled runners and torso points, including occlusion and adjacent lanes. Physical-device FPS, accuracy, GPU and NPU acceleration, battery and heat remain unmeasured.

To measure accuracy against independent labels, pass `--annotations runtime/annotations.jsonl`. Use one row per annotated frame with `frame` and `people`. For each person, supply a normalized `box` in left, top, right, bottom order and a 17-element COCO `keypoints` array of normalized `[x, y]` pairs or `null` for unmarked points. Use an empty array to annotate a frame without runners. The report matches boxes at 0.5 intersection-over-union and reports missed people, false positives, and shoulder/hip error in normalized image coordinates.

- **Runners** by Evworo, CC BY-SA 3.0. Used locally as supplied. [Source and license](https://commons.wikimedia.org/wiki/File:Runners.webm)
- **100 metres hurdles** by FISUTV, CC BY 3.0. Used locally as supplied. [Source and license](https://commons.wikimedia.org/wiki/File:100_metres_hurdles.webm)

## Candidate comparison and export

With licensed local YOLOv8n-pose and YOLO11n-pose checkpoints, run `evaluate_video.py --engine yolo --size 320 --device cpu` on the same clips and then use `--device 0` on the RTX laptop. The script accepts an annotated-overlay destination and records normalized landmarks. Use the same input size, threshold and sampling for each candidate. Annotate target runner positions independently before measuring missed runners, false detections or keypoint error.

`export_yolo_pose.py` accepts a local checkpoint and exports FP32, FP16 or INT8 in the installed Ultralytics environment. INT8 requires a dataset YAML with authorized representative data. Validate conversion by running the original and converted model on the same images and comparing boxes, keypoints and scores. YOLO evaluation and export are pending. Ultralytics documents AGPL and separate commercial terms for its code and models. This branch includes the optional tooling and uses the separately licensed MoveNet model for the diagnostic. [Ultralytics license terms](https://www.ultralytics.com/license)

## Dependencies

| Component | License or terms |
| --- | --- |
| React Native, VisionCamera, React Native Worklets and React Native WebView | MIT |
| LiteRT and OpenCV | Apache 2.0 |
| MoveNet MultiPose | Apache 2.0, © Google |
| ML Kit Text Recognition v2 | Google ML Kit terms for the bundled Android library |
| Barlow | SIL Open Font License, included with the Android assets |

[React Native license](https://github.com/facebook/react-native/blob/main/LICENSE) · [VisionCamera license](https://github.com/mrousavy/react-native-vision-camera/blob/main/LICENSE) · [LiteRT license](https://github.com/google-ai-edge/LiteRT/blob/main/LICENSE) · [ML Kit terms](https://developers.google.com/ml-kit/terms)

Model hash SHA-256 is `d4489f89e6bd6777a8b9a1a16189832131f84ff90d82fae729e670b84d7948dd`. Model weights, footage, overlays and crops go in ignored runtime storage.
