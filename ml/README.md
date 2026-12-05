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

## Robustness trial

The robustness trial uses COCO's published person and keypoint annotations. Its training and validation examples come from different image IDs in COCO train2017. Its final test images come from val2017. The selection favors sports, natural occlusion and crowded scenes. The preparation script uses images whose COCO metadata reports CC BY or CC BY-SA and keeps the source links with the manifest. [COCO dataset](https://cocodataset.org/#download)

The test applies the same six conditions to each model. It checks the clean photo, sensor noise, blurred faces, horizontal motion blur, a simulated post or rail, and the combined stress. The training folder contains a clean copy and one of the stress variants for each source image. When an artificial obstacle covers an annotated joint, its training label records that it is hidden. The final test excludes joints hidden by the obstacle from the visible torso metric.

Run the trial from the repository root with the pinned YOLO training and LiteRT export dependencies installed. Put datasets, results and checkpoints in an ignored directory.

```powershell
$trial = 'D:/TrackVelioPoseLab/robustness'
$checkpoint = 'D:/TrackVelioPoseLab/models/yolo11n-pose.pt'
$released = 'D:/TrackVelioPoseLab/yolo-android-assets/yolo11n-pose.tflite'

python ml/pose_robustness_data.py "$trial/annotations_trainval2017.zip" $trial
yolo pose train model="$checkpoint" data="$trial/data.yaml" project="$trial/training" name=pose-robustness-320 device=cpu epochs=4 imgsz=320 batch=4 workers=0 freeze=10 optimizer=AdamW lr0=0.00025 lrf=0.2 warmup_epochs=0.0 mosaic=0.0 mixup=0.0 close_mosaic=0 translate=0.05 scale=0.10 hsv_h=0.005 hsv_s=0.20 hsv_v=0.15 seed=1483 deterministic=True cache=False plots=False
$best = "$trial/training/pose-robustness-320/weights/best.pt"
python ml/export_yolo_pose.py $best --size 320 --format fp32 --direct
$candidate = "$trial/training/pose-robustness-320/weights/best-litert/best-normalized_float32.tflite"
python ml/benchmark_pose_robustness.py $trial "$trial/test.json" "$trial/coco-comparison" --model released $released --model tuned $candidate
```

The comparison runs both LiteRT files with the Android model dimensions, confidence threshold, overlap suppression and detection limit. It reports matched and missed targets at 0.50 box IoU. A visible shoulder or hip is correct if it is confidently predicted within 10% of the person's box diagonal. A missed person contributes missed torso points. CPU inference time is recorded independently of image preparation.

The benchmark also accepts a separate track manifest using the same schema as the generated COCO manifest. Use a scope of `runners_only` when human reviewers have labeled the selected race participants. Unmatched predictions in those photos can include correctly detected spectators and officials. The runner-only report omits precision for that reason.

### Trial results

The CPU trial completed four epochs using 240 training photos and 240 augmented copies. Another 48 source photos were set aside for validation. The final comparison ran 1,038 cases per model across 160 held-out COCO images and 13 separately labeled race-scene photos or frames. The race sample includes seven photos and six frames from two clips. The stress variants of a photo are related observations.

| Condition on the 160 COCO test images | Released person recall | Fine-tuned person recall | Released visible torso accuracy | Fine-tuned visible torso accuracy |
| --- | --- | --- | --- | --- |
| Clean | 57.12% | 63.33% | 75.69% | 79.49% |
| Sensor noise | 55.91% | 61.21% | 73.80% | 76.20% |
| Blurred faces | 52.88% | 60.76% | 68.47% | 73.65% |
| Motion blur | 54.09% | 59.09% | 71.97% | 73.50% |
| Foreground post or rail | 42.27% | 56.67% | 59.57% | 70.39% |
| Combined stress | 32.12% | 44.09% | 44.45% | 52.68% |
| All conditions | 49.07% | 57.53% | 66.55% | 71.60% |

Overall person precision was 85.94% for the released model and 89.97% after fine-tuning. The crowded subset contained 70 photos, each with at least four labeled people. Across its six conditions, recall went from 42.53% to 50.71%. Face blurring changed 153 of the 160 test images. The other seven had no labeled visible face points. Threshold calibration on validation tested 0.35 through 0.80. The existing 0.35 cutoff provided the highest fine-tuned recall among cutoffs meeting the released model's validation precision.

| Condition on the race sample | Released matches out of 46 | Fine-tuned matches out of 46 |
| --- | --- | --- |
| Clean | 26 | 30 |
| Sensor noise | 23 | 27 |
| Blurred faces | 20 | 22 |
| Motion blur | 29 | 27 |
| Foreground post or rail | 18 | 25 |
| Combined stress | 11 | 16 |

The number of matches across the six race conditions increased from 127 of 276 to 147 of 276. Unmatched predictions increased from 130 to 226. That figure includes legitimate detections of spectators, officials and other unlabeled people. The single spectators-only control returned five person detections in the released model and seven in the fine-tuned model on the clean photo. The model's person class covers spectators and runners. Assigning a race result requires the track boundary, direction and crossing logic.

The fine-tuned FP32 export preserved the Android tensor contract and matched its PyTorch checkpoint on eight race photos within the export verifier's tolerances. Its SHA-256 is `19c80e44b6fb2dcfc10c5ad73365ee302d53f29067536bbc2c9edba9b7300bb1`. The v1.0.5 preview packages this model for phone testing. The race sample is small, and the test covers individual frames. Phone performance, live tracking, bib OCR and crossing accuracy need their own measurements. [Fine-tuned preview](https://github.com/nandhancse/Trackvelio/releases/tag/v1.0.5-pose-preview)

The ignored trial folder contains `coco-comparison.csv`, `track-comparison.csv`, `threshold-calibration.json`, the race annotations and source credits. The build and evaluation scripts keep photos and weights outside the tracked repository.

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
