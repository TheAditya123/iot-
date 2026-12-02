# IoT++ Smart Room Occupancy Monitor

A Raspberry Pi 5 uses an HC-SR501 PIR sensor to trigger a camera only when
motion occurs. The Pi runs local person detection, reads real temperature and
pressure from a BMP280, saves the event in TinyDB, and publishes the metadata to
AWS IoT Core and DynamoDB. The dashboard reads TinyDB directly. Images stay on
the Pi.

```mermaid
flowchart LR
    A[PIR detects motion] --> B[Camera captures image]
    B --> C[OpenCV runs NanoDet locally]
    C --> D[Model finds people in image]
    D --> E[Pi creates count + one-sentence summary]
    L[BMP280 reads temperature + pressure] --> E
    E --> F[TinyDB saves event]
    F -->|Publish metadata over MQTT| G[AWS IoT Core<br/>iot/room/events]
    G --> J[AWS IoT Rule]
    J --> K[DynamoDB<br/>IoTEdgeEvents]
    F --> H[Local dashboard<br/>localhost:5000]
    B --> I[Image stays on Pi]
```

## Current status

| Component | Status | Evidence |
|---|---|---|
| Raspberry Pi software | Working | Python environment and required Pi/project packages load |
| Person detector | Working with test images | NanoDet counted two people in a person image and zero in a no-person image |
| TinyDB and MQTT outbox | Working | Events survive connection failure and restart; storage stress test retained every event |
| AWS IoT Core | Working | TLS connects; 12/12 QoS 1 soak messages were acknowledged |
| DynamoDB cloud storage | Working | IoT Rule persisted a real Pi event in `IoTEdgeEvents`, verified by exact `device_id` and `event_id` lookup |
| Dashboard | Working / upgraded | Live status, event history, newest local camera image, metrics, and agent chat on port 5000 |
| Operations agent | Working with real Codex AI | The Pi's ChatGPT-authenticated Codex CLI handles free-form questions; bounded local tools handle measured data and actions |
| CSI camera | Working | Camera Module 3 enumerates on CAM/DISP1 and saves real 1280 x 960 JPEGs |
| HC-SR501 PIR | Working | A real motion test produced a rising edge on BCM GPIO17 |
| BMP280 | Working | Chip ID `0x58` detected at `0x76`; latest real event recorded 23.0 C and 987.96 hPa |
| Full physical pipeline | Working | Real motion produced a JPEG, NanoDet result, BMP280 readings, TinyDB row, dashboard update, and AWS acknowledgment |
| Automated tests | Passing | 50/50 tests pass |

The complete PIR-to-AWS path has passed with real hardware and a real person.
Detailed evidence is in [docs/pi-bringup-status.md](docs/pi-bringup-status.md).

Production mode uses real hardware data only. It does not create simulated
motion, images, or person counts.

## TinyDB and image storage

| Data | Location | Purpose |
|---|---|---|
| Captured JPEG | `images/<event_id>.jpg` | Actual local photograph |
| Event database | `data/events.json` | Motion, image path, detection result, time, and publish state |
| Model | `models/object_detection_nanodet_2022nov.onnx` | Local person detection |

On this Pi, images are stored under `/home/iot/iot-project/images/`. TinyDB
stores the path, not the image bytes. Images are ignored by Git and are not
uploaded through MQTT.

```json
{
  "event": {
    "device_id": "room-monitor-pi",
    "event_id": "<uuid>",
    "timestamp": "<UTC timestamp>",
    "motion": true,
    "pir_gpio": 17,
    "image_path": "images/<uuid>.jpg",
    "people_count": 1,
    "person_confidences": [0.82],
    "inference_ms": 120.4,
    "inference_backend": "nanodet",
    "temperature_c": 21.96,
    "pressure_hpa": 988.50,
    "summary": "Motion was detected and one person was detected in the camera image."
  },
  "published": false
}
```

The values above show the schema only. Database and JPEG writes use atomic
replacement so incomplete writes do not replace the last valid file.

## Person detection

**High-level summary:** We chose a lightweight, pretrained NanoDet model and
stored it locally on the Raspberry Pi. OpenCV runs the deep neural network and
all of its calculations directly on the Pi's ARM CPU. The model examines the
camera image, distinguishes people from other objects, and returns the person
detections that the application counts. The image does not need to be sent to a
cloud AI service.

The model is stored as an **ONNX** file. ONNX, or Open Neural Network Exchange,
is a standard format for saving a trained neural network so software such as
OpenCV can run it without needing the original training framework. The ONNX
file contains the model structure and learned weights used for inference.

NanoDet is an object-detection model, not a language model. It predicts an
object class, confidence score, and location box for each object it sees. The
upstream model learned 80 COCO object classes; this project keeps only the
`person` class and counts the remaining person boxes.

| Item | Implementation |
|---|---|
| Model | NanoDet-m-plus-1.5x from [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_nanodet) |
| Training | Pretrained upstream on COCO; this project does not train new weights |
| Architecture | Lightweight one-stage, anchor-free object detector |
| Input | One camera image, letterboxed to 416 x 416 |
| Runtime | OpenCV DNN on the Raspberry Pi CPU |
| Filter | COCO `person` class above `PERSON_CONFIDENCE_THRESHOLD` |
| Output | Person count, confidence values, inference time, and backend name |
| Model size | About 3.8 MB; downloaded separately and SHA-256 verified |

NanoDet was chosen because its small ONNX file runs through OpenCV DNN directly
on the Pi's ARM CPU. It avoids a large PyTorch installation, an AI accelerator,
and cloud image processing. This keeps installation, inference, and the privacy
story simple while still providing object detection rather than basic whole-
image classification.

For each image, OpenCV preserves the aspect ratio while fitting it into a
416 x 416 canvas, normalizes the pixels, and runs the ONNX network. The network
returns class scores and bounding-box distances at four image scales. The code
decodes those values, keeps COCO class 0 (`person`) above the configured
threshold, and applies non-maximum suppression so overlapping predictions of
the same person are counted once. The number of remaining boxes becomes
`people_count`; their scores and total processing time are stored with it.

The detector does not identify faces or people. It averaged about 119.7 ms per
image during a 500-call Pi test. Continuous inference reached the Pi's thermal
limit, so running it only after PIR motion is a better fit for this project.

After detection, `src/summary.py` converts the measured count into one short
sentence. For example, `people_count: 1` becomes “Motion was detected and one
person was detected in the camera image.” This is intentionally based on the
real NanoDet result instead of adding a large vision-language model, so it adds
almost no delay and cannot invent objects the detector did not report.

```bash
.venv/bin/python scripts/download_model.py
.venv/bin/python scripts/inference_test.py /path/to/image.jpg
```

## BMP280 environment reading

The Bosch BMP280 is detected at I2C address `0x76`. On each PIR event the Pi
performs one low-power forced conversion and appends `temperature_c` and
`pressure_hpa` to the same TinyDB/MQTT event. It does not measure humidity.

Enable I2C once with `sudo raspi-config nonint do_i2c 0` and reboot, then configure:

```dotenv
BMP280_ENABLED=true
BMP280_BUS=1
BMP280_ADDRESS=0x76
```

## MQTT and AWS IoT

After each successful detection, the Pi publishes the result to the MQTT topic
`iot/room/events`. The `people_count` field communicates whether a person was
visible in the image:

| `people_count` | Meaning |
|---:|---|
| `0` | No person detected |
| `1` or more | Person detected; the value is the number of visible people |

Example MQTT message format (values are illustrative):

```json
{
  "device_id": "room-monitor-pi",
  "event_id": "8e4c...",
  "timestamp": "2026-09-24T03:57:11.632Z",
  "motion": true,
  "people_count": 1,
  "person_confidences": [0.82],
  "inference_ms": 120.4,
  "temperature_c": 21.96,
  "pressure_hpa": 988.50,
  "summary": "Motion was detected and one person was detected in the camera image."
}
```

Only this lightweight metadata is published. The JPEG remains on the Pi. If
MQTT is unavailable, TinyDB keeps the event and the Pi retries it later.

### DynamoDB cloud persistence

Cloud storage is additive: TinyDB remains the durable local source of truth.
Run `scripts/cloud_storage_setup.py` to create an AWS IoT Rule that writes
events from `iot/room/events` into the `IoTEdgeEvents` DynamoDB table using
`device_id` and `event_id` as its keys. The Pi never receives DynamoDB IAM
credentials. See [docs/cloud-database.md](docs/cloud-database.md).

## Run the project

```bash
cd ~/iot-project
python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install -r requirements-pi.txt
cp .env.example .env
.venv/bin/python scripts/download_model.py
```

Set `INFERENCE_BACKEND=nanodet` in `.env`, then use:

```bash
# Real hardware checks
.venv/bin/python scripts/hardware_test.py camera
.venv/bin/python scripts/hardware_test.py pir --timeout 120
.venv/bin/python scripts/hardware_test.py bmp280

# One local PIR-triggered event
.venv/bin/python -m src.main --local-only --count 1

# AWS-enabled monitor
.venv/bin/python -m src.main

# Dashboard, in another terminal
.venv/bin/python -m src.dashboard
```

| Interface | Address |
|---|---|
| Dashboard on Pi | `http://localhost:5000/` |
| Dashboard on LAN | `http://raspberrypi.local:5000/` |
| JSON/image APIs | `/api/status`, `/api/events`, `/api/metrics`, and `/api/latest-image` |

## Main files

| File | Responsibility |
|---|---|
| `src/main.py` | PIR-triggered capture, inference, TinyDB persistence, and MQTT retry |
| `src/pir.py` | Real HC-SR501 input on BCM GPIO17 |
| `src/camera.py` | Picamera2 capture and atomic JPEG saving |
| `src/inference.py` | NanoDet person detection and timing |
| `src/environmental.py` | Real BMP280 temperature and pressure conversion over I2C |
| `src/summary.py` | One-sentence description of the measured occupancy result |
| `src/database.py` | TinyDB history and durable MQTT outbox |
| `src/mqtt_client.py` | AWS IoT TLS connection and QoS 1 publishing |
| `src/dashboard.py` | Local Flask server, TinyDB-backed APIs, and agent endpoints |
| `src/operations_agent.py` | Bounded IoT tools, optional AI planner, fallback planner, and truthful answer formatting |
| `src/runtime_settings.py` | Atomic live detector-threshold override used by agent actions |
| `templates/dashboard.html` | Responsive Smart Room frontend |
| `static/dashboard.css` / `static/dashboard.js` | Local UI styling, live refresh, chart, and event table |
| `scripts/cloud_storage_setup.py` | Provision AWS IoT Rule → DynamoDB cloud persistence |
| `scripts/cloud_db_test.py` | Verify a known real event exists in DynamoDB |
| `scripts/hardware_test.py` | Real camera, PIR, and BMP280 checks |

## Smart Room Operations Agent

The localhost dashboard includes a real AI operations-agent chat panel. On this
Pi, the already authenticated Codex CLI interprets free-form questions and
selects one explicit tool. Codex runs with its shell, browser, apps, and plugins
disabled for dashboard requests. Local Python validates the selection and reads
the actual TinyDB/system state or requests a camera capture from the monitor.

The agent can inspect occupancy history, compare days, filter high-occupancy
events, run sensor/AWS diagnostics, capture and infer once through the running
monitor's camera command channel, change the bounded live person-confidence
threshold, export a CSV report, and answer general questions about the project.
If Codex or Wi-Fi is unavailable, the three prepared buttons still work through
the deterministic local fallback. The agent never fabricates sensor values.

See [docs/operations-agent.md](docs/operations-agent.md) for setup and the exact
classroom demo.

## Repository AI assistant

Start Codex from this repository and describe the change in normal language:

```bash
cd ~/iot-project
codex
```

Codex automatically reads `AGENTS.md`, which contains the verified hardware,
pipeline, file map, extension rules, tests, and security constraints for this
project. A new user can request changes such as “add an optional light sensor”
or “change the dashboard status” without repeating the full project history.
The agent still requires the user for physical wiring and account logins.

## Verification

```bash
.venv/bin/python -m compileall -q src scripts tests
.venv/bin/python -m unittest discover -s tests -v
```

The core Pi install does not require the OpenAI Python package or a separate API
key because the dashboard can use the Pi's existing Codex login. An OpenAI API
key remains an optional alternative through `requirements-agent.txt` and the
ignored `.env.agent` file. The three classroom buttons continue to work through
the local fallback if neither AI route is available.

## Remaining work

| Priority | Task | Completion check |
|---:|---|---|
| 1 | Test more real room scenes | Record useful counts and tune the confidence threshold if needed |
| 2 | Compare triggered and continuous inference | Record inference count, latency, CPU use, and temperature |
| 3 | Add automatic startup if needed | Enable services only after the final demo setup is stable |

## Files kept out of Git

`.gitignore` excludes `.env`, `.env.aws`, `.venv/`, `certs/`, generated images,
TinyDB runtime data, downloaded models, and Python caches. Never commit the AWS
device private key or certificate.
