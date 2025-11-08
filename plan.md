Phase 0. Project scaffold

Deliverables

Vite TS project with strict TypeScript

Local HTTPS for camera permissions

Basic UI panel for controls

Dual-canvas layout: one processing canvas, one output canvas

Tasks

Create project

npm create vite@latest doppelganger -- --template vanilla-ts

cd doppelganger && npm i

npm i -D vite-plugin-basic-ssl

Vite config with HTTPS

Enable basicSsl() in vite.config.ts

Set server.host: true, server.https: true

Basic structure

/src
  /core
    camera.ts
    pipeline.ts
    compositor.ts
    calibration.ts
    types.ts
  /ui
    controls.ts
  main.ts
  styles.css
index.html


Types

export type Vec2 = { x: number; y: number };
export type Homography = number[]; // 3x3 row-major
export type AppState = {
  videoEl: HTMLVideoElement;
  inputCanvas: HTMLCanvasElement;   // processing
  outputCanvas: HTMLCanvasElement;  // projector
  running: boolean;
  calibration?: Homography;
  params: {
    model: "pose" | "selfieSeg";
    targetFPS: number;
    echoTrail: number;     // 0..1
    ghostOpacity: number;  // 0..1
    ghostDistance: number; // px
    ghostCount: number;    // integer
    blurPx: number;        // px
    chromaShiftPx: number; // px
  };
};


Camera bootstrap

camera.ts exports initCamera(constraints): Promise<HTMLVideoElement>

Use requestVideoFrameCallback with a fallback to requestAnimationFrame

Minimal UI

A toggle Run/Stop button

Sliders bound to AppState.params

Accept checks

HTTPS dev server runs

Camera feed visible on inputCanvas

UI sliders update state


Phase 1. MediaPipe integration

Goal
Real-time person signal. Two options you can toggle.

Tasks

Install MediaPipe Tasks JS or Solutions

For body landmarks: @mediapipe/tasks-vision (Pose Landmarker)

For segmentation: @mediapipe/selfie_segmentation or Tasks ImageSegmenter if you prefer Tasks API

pipeline.ts

Create PoseTracker interface with init(), estimate(video), returns { landmarks, box }

Create Segmentation interface with init(), maskFor(video) returns ImageBitmap | ImageData

Downscale for inference

Create an offscreen canvas at max(256, min(videoSize)) for model input

Timing

Decouple inference rate from render rate

Run inference at state.params.targetFPS using a timer or frame budget

Accept checks

Landmarks draw overlay dots on input canvas

Segmentation produces a person mask

Toggling between pose and segmentation works without crash

Phase 2. Ghost and trail compositor

Goal
Create the Doppelgänger look. Echoed silhouettes that drift or orbit around the subject, with blur and additive blending.

Tasks

compositor.ts

API: render({video, mask?, landmarks?}, outputCtx, state)

Keep a circular buffer of previous person cutouts for trails. Size = N = ceil(state.params.echoTrail * 12)

Extract person layer:

If using segmentation: apply mask to video frame. Store as ImageBitmap

If using pose only: derive a soft elliptical mask from shoulders to hips and crop

Visual treatments

Echo trail: draw previous cutouts with decreasing alpha

Ghost copies: position offsets around user centroid

Compute centroid from bounding box or average of hip/shoulder landmarks

For ghostCount, place copies at angles on a circle with radius ghostDistance

Blur pass for each copy

Simple stack blur on a temp canvas, or use CSS filter: blur() if performance holds

Additive blend for glow

Set globalCompositeOperation = "lighter" for ghost draws, then reset to source-over

Optional chromatic aberration

Draw the same bitmap three times with subpixel offsets in R, G, B channels using globalCompositeOperation = "screen" and a channel mask trick on a temp canvas

Performance

Convert frames to ImageBitmap with createImageBitmap to reduce main thread work

Reuse temporary canvases

Provide a “Low GPU” switch that disables blur and chroma shift

Accept checks

Clear ghost copies surround the user

Echo trail looks smooth at 30 FPS on your target laptop

Turning off blur improves FPS as expected

Phase 3. Projector alignment and mapping

Goal
Manual alignment that warps the output canvas to match the projection surface.

Tasks

calibration.ts

Implement a four-corner homography calibration

Show a draggable quad overlay on the output canvas. Corners: TL, TR, BR, BL

Compute 3x3 homography H from output canvas coordinates to projector surface coordinates

Persist H in localStorage

Warped draw

Two approaches:

WebGL: draw processed frame as a texture then apply H in the vertex shader

CPU: map via ctx.setTransform can only do affine, so prefer WebGL for perspective warp

If you want no extra libs, write a tiny WebGL2 pipeline

Fullscreen tri

uMatrix uniform for homography

Alignment UX

Hotkey C toggles calibration mode

When active, show checkerboard grid and coordinates

Button to reset corners to canvas bounds

Multi-display

Add “Open Projector Window” button that calls window.open with a bare HTML page that hosts the output canvas

Use postMessage to push frames or share state

Optionally use OffscreenCanvas in the child window for faster drawing

Accept checks

You can drag corners to align to a rectangle in the physical scene

Homography persists and loads on refresh

Output matches the physical surface without visible skew

Phase 4. Robustness and lighting response

Goal
Doppelgänger responds to movement and ambient light shifts.

Tasks

Motion sensitivity

Compute frame-diff magnitude within the person mask

Increase ghost count or distance slightly when motion is high

Ambient light proxy

Track average scene luminance from the non-person region

Lower ghost opacity in bright scenes to prevent washout

Soft floor clamp

Prevent ghosts from clipping into the floor using a horizontal plane

Add a manual “floor line” calibration value in pixels or a y-coordinate in normalized space

Accept checks

Faster movement increases the effect

Brighter room reduces ghost opacity

No obvious clipping through the floor line

Phase 5. Controls and presets

Goal
Store presets for different venues and quick setup.

Tasks

Controls in controls.ts

Sliders for opacity, distance, count, blur, chroma shift, targetFPS

Toggles for segmentation vs pose, additive blend, low GPU

Buttons: Save Preset, Load Preset, Reset

Presets model

export type Preset = {
  name: string;
  params: AppState["params"];
  calibration?: Homography;
};


Persist presets in indexedDB or localStorage

Quick actions

“Soft Glow” preset

“Echo Orbit” preset

“Minimal” preset

Accept checks

Presets switch the look instantly

Calibration can be included or excluded per preset

Phase 6. Performance pass

Goal
Lock 30 or 60 FPS on target hardware.

Tasks

Use createImageBitmap for incoming frames

Throttle model input size dynamically based on recent frame time

Optionally move segmentation to a Web Worker with OffscreenCanvas for pre-mask drawing

Use requestVideoFrameCallback for steady pacing

Avoid full-canvas clears where possible. Use partial invalidation if your warping allows it

Accept checks

Stable FPS under motion

CPU stays in a sane range

No GC spikes during long runs

Phase 7. Packaging and deployment

Tasks

npm run build produces a static site

Document projector setup in README.md

Add a “Kiosk mode” flag that auto-opens the projector window and hides the control UI

Accept checks

One-click startup in a gallery setting

Recover from refresh with last preset and calibration

Key code sketches

Homography solver signature

// calibration.ts
export function computeHomography(src: Vec2[], dst: Vec2[]): Homography { /* DLT + normalization */ }
export function applyHomography(H: Homography, x: number, y: number): Vec2 { /* map point */ }


Render loop skeleton

// pipeline.ts
export async function run(state: AppState) {
  let lastInfer = 0;
  const inferInterval = 1000 / state.params.targetFPS;

  const step = async (now: number) => {
    if (!state.running) return;
    const { videoEl, inputCanvas, outputCanvas } = state;

    const doInfer = now - lastInfer >= inferInterval;
    if (doInfer) {
      // produce landmarks or mask
      // store in module scope for compositor
      lastInfer = now;
    }

    // always render
    await compositor.render(currentSignal, outputCanvas.getContext("2d")!, state);

    if ("requestVideoFrameCallback" in videoEl) {
      (videoEl as any).requestVideoFrameCallback(step);
    } else {
      requestAnimationFrame(step);
    }
  };
  if ("requestVideoFrameCallback" in state.videoEl) {
    (state.videoEl as any).requestVideoFrameCallback(step);
  } else {
    requestAnimationFrame(step);
  }
}


Camera init

// camera.ts
export async function initCamera(w = 1280, h = 720): Promise<HTMLVideoElement> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: w }, height: { ideal: h }, facingMode: "user" },
    audio: false
  });
  const video = document.createElement("video");
  video.srcObject = stream;
  video.playsInline = true;
  await video.play();
  return video;
}

Minimal dependency list

@mediapipe/tasks-vision for Pose or Segmentation

vite-plugin-basic-ssl for local HTTPS

No UI framework. Plain TS controls for reliability

Optional tiny WebGL helper that you write once. Avoid big render libs

Testing checklist

Works with a single projector display and one control display

Recovers if camera device ID changes

Preset saved. Reload restores it

Calibration toggling does not crash the render loop

30 FPS with segmentation on a midrange laptop

60 FPS with pose-only mode