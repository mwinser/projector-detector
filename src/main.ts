import { initCamera } from "./core/camera";
import type { AppState } from "./core/types";
import { initControls } from "./ui/controls";
import { initCalibration, toggleCalibration, applyCalibration, resetCalibration, drawCalibrationOverlay } from "./ui/calibration";
import { loadHomography } from "./core/calibration";
import { initWarp } from "./core/warp";

async function bootstrap(): Promise<void> {
	const inputCanvas = document.getElementById("inputCanvas") as HTMLCanvasElement | null;
	const outputCanvas = document.getElementById("outputCanvas") as HTMLCanvasElement | null;
	const controlsRoot = document.getElementById("controls") as HTMLElement | null;
	if (!inputCanvas || !outputCanvas || !controlsRoot) {
		throw new Error("Missing required DOM elements");
	}

	const videoEl = await initCamera(inputCanvas.width, inputCanvas.height);

	const state: AppState = {
		videoEl,
		inputCanvas,
		outputCanvas,
		running: false,
		calibration: loadHomography() ?? undefined,
		params: {
			model: "pose",
			targetFPS: 30,
			echoTrail: 0.12,
			ghostOpacity: 1,
			ghostDistance: 120,
			ghostCount: 0,
			blurPx: 8,
			chromaShiftPx: 1.5
		}
	};

	// WebGL warping will be initialized on-demand when calibration is applied

	// Initialize calibration UI
	initCalibration(outputCanvas, state);

	// Keyboard handler for calibration toggle (C key)
	document.addEventListener("keydown", (e) => {
		if (e.key === "c" || e.key === "C") {
			if (!e.ctrlKey && !e.metaKey && !e.altKey) {
				toggleCalibration(state);
				e.preventDefault();
			}
		}
	});

	initControls(controlsRoot, state);
}

bootstrap().catch((err) => {
	console.error(err);
});


