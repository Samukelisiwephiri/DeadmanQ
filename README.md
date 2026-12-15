# DeadmanQ

DeadmanQ is a prototype watchdog and incident-recorder demo for QNX 8.0. It combines a QNX resource manager, a Python telemetry service, a Node.js WebSocket gateway, and a React dashboard. The MIT license is in [`LICENSE`](./LICENSE).

## Problem and motivation

Robots and industrial controllers need a predictable way to reject invalid actuator commands and enter a safe state when a controller stops communicating. A general-purpose operating-system watchdog may restart a process or machine, but it does not necessarily validate each actuator frame or preserve useful fault context.

QNX 8.0's microkernel resource-manager model makes a device such as `/dev/deadmanq` a natural boundary between controller clients and a safety service. A production design can use `CLOCK_MONOTONIC` timers and kernel pulses for watchdog deadlines, and a shared-memory ring buffer for low-overhead flight recording. Monotonic time is not affected by wall-clock adjustments; pulses provide an event-driven deadline mechanism; and shared memory avoids copying every recorder frame between processes.

**Prototype limits:** this repository currently demonstrates frame validation, safe-output clamping, `devctl()` re-arm, simulated watchdog behavior in Python, and a Python in-process black-box buffer. The QNX C resource manager does **not yet** implement a pulse-based timeout or shared-memory recorder. Do not use this prototype to control real equipment or treat it as safety-certified.

## Architecture

```text
Controller
    │ frame write / devctl(REARM)
    ▼
/dev/deadmanq — QNX 8.0 C resource manager
    │ readable state=... fault=... seq=... output=...
    ▼
Python FastAPI + SQLite
    │ HTTP polling / commands (host simulator mode)
    ▼
Node.js Express + WebSocket gateway
    ▼
React flight-recorder dashboard
```

In the default host mode, Python simulates the watchdog and stores incident records in SQLite. In native mode, Python reads the text status exposed by `/dev/deadmanq` (or a readable file/FIFO supplied via `QNX_DEVICE_PATH`) and publishes telemetry. Native mode is telemetry-only; use the QNX test client to submit frames and re-arm the device.

## QNX 8.0 build and verification

Run these commands in a QNX SDP 8.0 development environment with the `ntox86_64` compiler variant:

```sh
source ~/qnx800/qnxsdp-env.sh
cd qnx-target
make clean
make ARCH=ntox86_64
```

For an ARM64 target, use `make clean && make ARCH=ntoaarch64`. The Makefile builds both `deadmanq_resmgr` and `test_client`.

Boot a QNX 8.0 x86_64 VM in QEMU using a bootable disk image configured for your installed QNX SDP/BSP. For example, with a bootable qcow2 image and QEMU installed:

```sh
qemu-system-x86_64 -machine q35 -m 4096 \
  -drive file="$QNX_QEMU_IMAGE",format=qcow2 \
  -serial mon:stdio
```

The VM image, firmware, and device options are BSP-specific; set `QNX_QEMU_IMAGE` to your own bootable image. After copying the two binaries into the QNX VM, run:

```sh
./deadmanq_resmgr &
./test_client
```

The client sends five valid frames, submits an out-of-range command, verifies `SAFE_HOLD` with output clamped to zero, then calls `devctl(REARM)` and verifies the device returns to `ACTIVE`. The device text status uses fields such as `state=SAFE_HOLD fault=OUT_OF_BOUNDS seq=6 output=0`.

### QNX evidence in the source

- `qnx-target/Makefile` builds both programs with QNX `qcc`; `ARCH=ntox86_64` selects the x86_64 QNX target and `ARCH=ntoaarch64` selects ARM64.
- `qnx-target/deadmanq_resmgr.c` uses QNX resource-manager dispatch and I/O APIs to expose `/dev/deadmanq`, validate frames, enter `SAFE_HOLD`, and handle the `devctl(REARM)` request.
- `qnx-target/deadmanq_protocol.h` defines the device frame, command bounds, fault codes, and QNX `devctl` request.
- `qnx-target/test_client.c` exercises the device interface and checks valid frames, safe output clamping, and re-arm.

These files show the QNX-specific implementation. They are not a substitute for captured build/run evidence: record a successful build and test-client run in QNX SDP 8.0 on the selected QEMU or hardware target, and include that genuine run in the public demo video.

## Run the web stack

Start each service in its own terminal from the repository directory.

### 1. Python API — port 8010

```sh
cd backend-python
python -m pip install -r requirements.txt
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8010
```

To read native device telemetry on QNX, set the flag and optional path before starting Python:

```sh
DEADMANQ_NATIVE=1 QNX_DEVICE_PATH=/dev/deadmanq \
  python -m uvicorn main:app --host 0.0.0.0 --port 8010
```

If `DEADMANQ_NATIVE` is unset or `0`, the host simulator is used without requiring QNX. In native mode, malformed or unavailable device status is reported as an API error rather than silently switching to simulation.

### 2. Node.js gateway — port 4000

```sh
cd backend-node
npm install
npm start
```

The gateway defaults to `http://127.0.0.1:8010`; set `PYTHON_API` to override it.

### 3. DeadmanQ dashboard — port 5173

```sh
cd dashboard
npm install
npm run dev -- --host 127.0.0.1
```

The dashboard proxies `/api` HTTP and WebSocket traffic to the Node gateway on port 4000. Start both backend services before opening <http://127.0.0.1:5173/>.

### Python tests

```sh
cd backend-python
pytest
```

## Deploy all services to Vercel

The repository-root `vercel.json` groups the screenshot-matched TanStack DeadmanQ dashboard, Express gateway, and FastAPI service into one Vercel Services deployment. Public `/api/*` requests route to Express; Express reaches FastAPI through a private Vercel service binding. The dashboard's live chart, fault controls, recorder, and incident list use the backend through same-origin HTTP and WebSocket routes.

Import the repository root in Vercel with the **Services** preset. Vercel builds each service from its configured root. The Node service exports its HTTP server for WebSocket support; Vercel WebSocket connections are duration-limited, so the dashboard reconnects automatically.

On Vercel, SQLite uses the function's writable temporary directory. That directory and the Python simulator's in-memory state are not durable or shared across function instances. This deployment is suitable for a prototype/demo, not persistent incident history or safety-critical control. Durable, shared state requires an external database and corresponding configuration.

## Verification assets and submission

Screenshots and a hosted demo recording must show actual runs; none are included yet. Add genuine captures after running the QNX VM and dashboard:

- QNX 8.0 terminal showing the resource manager running and `test_client` passing.
- Dashboard showing `ACTIVE` telemetry.
- Dashboard showing `SAFE_HOLD`, output `0`, and the frozen fault timeline.

Suggested 2–3 minute demo outline:

- **0:00–0:35:** Explain the controller fault problem and architecture.
- **0:35–1:25:** Show QNX 8.0 compilation, resource-manager startup, and test-client fault/re-arm verification.
- **1:25–2:30:** Show the dashboard streaming, trigger a fault, inspect the clamped output and recorder, export JSON, and re-arm.

For Devpost, select **Low-level Software** or **Robotics & Medical**. Describe the automated tests, EWMA latency anomaly detection, and the recorder as implemented in this prototype; do not describe the current Python list buffer as zero-copy/shared memory. Add the public video URL and screenshots once captured.
