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

Two CPU threads, a confidence threshold of 0.35 and one warm-up invocation. MoveNet ran through LiteRT with XNNPACK. The original YOLO weights ran through PyTorch 2.9.1 CPU and Ultralytics 8.3.253. Each row uses 120 sampled frames. The script measures inference separately from resizing and decoding. Android builds and other work shared the host during parts of the tests.

| Model | Footage | Input | Frames with a detection | Frames with multiple detections | Median inference | p95 inference |
| --- | --- | --- | --- | --- | --- | --- |
| MoveNet MultiPose | Runners, stride 4 | 256×256 | 6 / 120 | 0 / 120 | 48.37 ms | 69.35 ms |
| MoveNet MultiPose | Runners, stride 4 | 320×320 | 34 / 120 | 15 / 120 | 72.12 ms | 126.27 ms |
| MoveNet MultiPose | 100 metres hurdles, stride 5 | 256×256 | 38 / 120 | 8 / 120 | 66.25 ms | 97.74 ms |
| YOLOv8n-pose | Runners, stride 4 | 320×320 | 95 / 120 | 72 / 120 | 128.90 ms | 295.03 ms |
| YOLO11n-pose | Runners, stride 4 | 320×320 | 115 / 120 | 88 / 120 | 74.35 ms | 117.80 ms |

The clips lack ground-truth labels, so the frame counts cannot establish precision or recall. YOLO11n-pose reported detections in the most sampled Runners frames. The final selection requires finish-line recordings with labeled runners and torso points, including occlusion and adjacent lanes. Physical-device FPS, accuracy, GPU and NPU acceleration, battery and heat remain unmeasured.

To measure accuracy against independent labels, pass `--annotations runtime/annotations.jsonl`. Use one row per annotated frame with `frame` and `people`. For each person, supply a normalized `box` in left, top, right, bottom order and a 17-element COCO `keypoints` array of normalized `[x, y]` pairs or `null` for unmarked points. Use an empty array to annotate a frame without runners. The report matches boxes at 0.5 intersection-over-union and reports missed people, false positives, and shoulder/hip error in normalized image coordinates.

- **Runners** by Evworo, CC BY-SA 3.0. Used locally as supplied. [Source and license](https://commons.wikimedia.org/wiki/File:Runners.webm)
- **100 metres hurdles** by FISUTV, CC BY 3.0. Used locally as supplied. [Source and license](https://commons.wikimedia.org/wiki/File:100_metres_hurdles.webm)

## Candidate comparison and export

Use a separate research environment for YOLO. The measured CPU run used `pip install --index-url https://download.pytorch.org/whl/cpu torch==2.9.1 torchvision==0.24.1` followed by `pip install ultralytics==8.3.253`. Set `YOLO_CONFIG_DIR` to an existing local directory for the experiment. Run `evaluate_video.py --engine yolo --size 320 --device cpu` with the two pinned checkpoints. Use the same input size, threshold and sampling for each candidate. [Ultralytics pretrained weights](https://github.com/ultralytics/assets/releases/tag/v8.3.0)

| Checkpoint file | Bytes | SHA-256 |
| --- | --- | --- |
| `yolov8n-pose.pt` | 6,832,633 | `c6fa93dd1ee4a2c18c900a45c1d864a1c6f7aba75d84f91648a30b7fb641d212` |
| `yolo11n-pose.pt` | 6,255,593 | `869e83fcdffdc7371fa4e34cd8e51c838cc729571d1635e5141e3075e9319dc0` |

`export_yolo_pose.py` accepts a local checkpoint and exports FP32, FP16 or INT8. INT8 requires a dataset YAML with authorized representative data. RTX benchmarking remains pending. The TrackVelio YOLO preview distributes the converted Ultralytics YOLO11n Pose checkpoint under AGPL-3.0. The original checkpoint, converted model and matching TrackVelio source are available from the [preview release](https://github.com/nandhancse/Trackvelio/releases/tag/v1.0.4-pose-preview). [Ultralytics license terms](https://www.ultralytics.com/license)

### Android YOLO Pose experiment

The local Android test build uses the pinned YOLO11n Pose checkpoint and a 320×320 FP32 LiteRT model. Install `onnx2tf==2.6.5` in the YOLO export environment. Run the direct exporter and compare the result against the checkpoint with authorized runner photos.

```powershell
python -m pip install 'onnx2tf==2.6.5'
python ml/export_yolo_pose.py runtime/yolo11n-pose.pt --size 320 --format fp32 --direct
python ml/verify_yolo_pose_export.py runtime/yolo11n-pose.pt runtime/yolo11n-pose-litert/yolo11n-pose-normalized_float32.tflite runtime/runner-test.jpg
```

The input is `[1, 320, 320, 3]` RGB float32 in the range 0 to 1. The output is `[1, 56, 2100]` float32. Channels contain centre-format boxes, person scores and 17 COCO keypoints. Box and point coordinates are normalized to the letterboxed input. Android maps them back to the photo and suppresses overlapping predictions. The output cap is 12 people per photo.

The tested FP32 artifact uses 11,636,740 bytes. SHA-256 is `8c80db414b993ef1f93662ba89edd3e1c06e6ff39763305482f55bf097078fed`. Person counts matched the checkpoint on all six sampled photos from the two clips. Confident boxes and keypoints were within three input pixels and person scores within 0.02 of the checkpoint. Median LiteRT inference was 117.9 ms on the laptop CPU for those photos. The FP16 export failed to prepare a convolution on the desktop CPU interpreter. Physical-phone latency, sustained camera performance and crossing accuracy remain to be measured.

The test APK uses the existing photo analysis button and bib OCR. All crops share an eight-second OCR wait budget per photo. A timed-out crop can finish in the background before the engine starts another OCR task. Detected people can appear with unknown bib numbers. Streaming inference, race crossing submission and ranking are later integration steps. [Android test setup](../apps/mobile/README.md#yolo-pose-test-build)

The signed test APK matched the checkpoint counts on all six photos in the Android emulator and returned 17 keypoints for each detection. It read `18` from a separate controlled OCR crop. These checks exercise the installed model and OCR runtime on Android.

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
