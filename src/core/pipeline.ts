import { render as renderCompositor } from "./compositor";
import type { AppState } from "./types";
import { estimatePose, segmentPerson, type PosePoint } from "./vision";

export async function run(state: AppState): Promise<void> {
	state.running = true;
	let lastInfer = 0;
	const inferInterval = 1000 / state.params.targetFPS;

	// Phase 1: hold current signal shared with compositor
	let currentLandmarks: PosePoint[] | null = null;
	let currentBox: { x: number; y: number; w: number; h: number } | null = null;
	let currentMask: ImageBitmap | null = null;

	const step = async (now: number, meta?: VideoFrameCallbackMetadata) => {
		if (!state.running) return;
		const { videoEl, inputCanvas, outputCanvas } = state;
		const tsMs = meta?.mediaTime != null ? meta.mediaTime * 1000 : now;

		// Phase 0: draw camera to input canvas every frame
		const inCtx = inputCanvas.getContext("2d");
		if (inCtx) {
			inCtx.drawImage(videoEl, 0, 0, inputCanvas.width, inputCanvas.height);
		}

		// Placeholder "inference pacing" for future phases
		const doInfer = now - lastInfer >= inferInterval;
		if (doInfer) {
			// Phase 1: run ML inference (pose or segmentation)
			if (state.params.model === "pose") {
				const res = await estimatePose(videoEl, tsMs, inputCanvas);
				currentLandmarks = res.landmarks;
				currentBox = res.box ?? null;
				// Dispose previous mask if switching
				if (currentMask && "close" in currentMask) {
					try {
						(currentMask as any).close();
					} catch {}
				}
				currentMask = null;
			} else {
				const res = await segmentPerson(videoEl, tsMs);
				// Replace mask safely to avoid stale frames and leaks
				if (currentMask && "close" in currentMask) {
					try {
						(currentMask as any).close();
					} catch {}
				}
				currentMask = res.maskBitmap;
				currentLandmarks = null;
				currentBox = null;
			}
			lastInfer = now;
		}

		// Phase 1: draw overlays onto input canvas
		if (inCtx) {
			if (currentLandmarks) {
				inCtx.save();
				inCtx.fillStyle = "#6ee7b7";
				for (const p of currentLandmarks) {
					inCtx.beginPath();
					inCtx.arc(p.x, p.y, 3, 0, Math.PI * 2);
					inCtx.fill();
				}
				// optional box
				if (currentBox) {
					inCtx.strokeStyle = "rgba(110,231,183,0.8)";
					inCtx.lineWidth = 2;
					inCtx.strokeRect(currentBox.x, currentBox.y, currentBox.w, currentBox.h);
				}
				inCtx.restore();
			}
			if (currentMask) {
				inCtx.save();
				// draw the mask scaled to canvas, tinted
				inCtx.globalAlpha = 0.35;
				inCtx.drawImage(currentMask, 0, 0, inputCanvas.width, inputCanvas.height);
				inCtx.restore();
			}
		}

		// Always render to output via compositor
		const outCtx = outputCanvas.getContext("2d");
		if (outCtx) {
			await renderCompositor(
				{
					video: videoEl,
					mask: currentMask,
					landmarks: currentLandmarks,
					box: currentBox
				},
				outCtx,
				state
			);
			
			// Send frame to projector window if open
			const projectorWindow = (state as any).projectorWindow;
			if (projectorWindow && !projectorWindow.closed) {
				try {
					// Send canvas as image data URL (simpler than ImageData transfer)
					const imageDataUrl = outputCanvas.toDataURL("image/png");
					projectorWindow.postMessage({
						type: "frame",
						imageDataUrl: imageDataUrl
					}, "*");
				} catch (e) {
					// Window might be closed or cross-origin
					delete (state as any).projectorWindow;
				}
			}
		}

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

export function stop(state: AppState): void {
	state.running = false;
}


