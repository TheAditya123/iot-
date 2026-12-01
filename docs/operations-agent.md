# Smart Room Operations Agent

The dashboard contains a real Codex-powered chat agent plus three reliable demo
buttons: **Room summary**, **Check system**, and **Capture now**.

## How it works

```text
Question → Codex understands the request → bounded local tool → real result
```

Codex is the language planner. It can answer general project questions and
select one of the monitor's explicit tools. Local Python performs the selected
operation using TinyDB, the Pi, or the monitor's camera command channel. This
keeps live sensor and cloud claims tied to measured results.

The available tools cover current status, occupancy summaries, day comparison,
event filtering, sensor and AWS health, one camera capture plus NanoDet
inference, confidence-threshold changes, and CSV export.

## AI modes

| Dashboard label | Meaning |
|---|---|
| `Codex AI` | Real model response using the Pi's ChatGPT-authenticated Codex CLI |
| `OpenAI API` | Real model response using an optional API project key |
| `Local mode` | Offline phrase matcher for the three prepared demo actions |

The current Pi is already signed into Codex. No separate API key is required:

```bash
codex login status
```

Dashboard Codex requests run with shell, browser, apps, and plugins disabled.
Codex receives a short non-secret project description and recent chat text. It
does not receive certificate files, private keys, `.env.aws`, or arbitrary
terminal access.

An OpenAI API project key is an optional alternative. Put it in the ignored
`.env.agent` file after installing `requirements-agent.txt`. API billing is
separate from a ChatGPT subscription.

## Monitor integration

When the long-running monitor is active, **Capture now** sends a local command
to that process. The monitor reuses its open Picamera2 connection, captures a
real JPEG, and runs NanoDet. This prevents two processes from competing for the
camera. If the monitor is stopped, the dashboard can open the camera itself.

The newest JPEG in `images/` is displayed on the dashboard and remains on the
Pi. Manual agent captures do not invent PIR events or upload images to AWS.

## Demo

1. Start the monitor with `.venv/bin/python -m src.main`.
2. Open `http://raspberrypi.local:5000/`.
3. Ask a normal question such as “How does person detection work?”
4. Use **Room summary** and **Check system**.
5. Use **Capture now** and watch the latest image update.

Run `.venv/bin/python scripts/agent_preflight.py` to verify agent routing against
the running dashboard.

## Safety and fallback

- TinyDB remains the local source of truth.
- Hardware and AWS results come from local tools, not model guesses.
- Capture and threshold changes require explicit commands.
- A deterministic fallback preserves the prepared buttons during an AI outage.
- The dashboard is intended for localhost or a trusted classroom LAN.
