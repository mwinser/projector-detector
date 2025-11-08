import type { AppState } from "../core/types";
import { run, stop } from "../core/pipeline";
import { toggleCalibration, applyCalibration, resetCalibration, getCalibrationState } from "./calibration";

type SliderSpec = {
	key: keyof AppState["params"];
	label: string;
	min: number;
	max: number;
	step: number;
	format?: (v: number) => string;
};

const sliders: SliderSpec[] = [
	{ key: "targetFPS", label: "Target FPS", min: 5, max: 60, step: 1, format: (v) => `${v.toFixed(0)} fps` },
	{ key: "echoTrail", label: "Echo Trail", min: 0, max: 1, step: 0.01, format: (v) => v.toFixed(2) },
	{ key: "ghostOpacity", label: "Ghost Opacity", min: 0, max: 1, step: 0.01, format: (v) => v.toFixed(2) },
	{ key: "ghostDistance", label: "Ghost Distance", min: 0, max: 400, step: 1, format: (v) => `${v.toFixed(0)} px` },
	{ key: "ghostCount", label: "Ghost Count", min: 0, max: 12, step: 1, format: (v) => `${v.toFixed(0)}` },
	{ key: "blurPx", label: "Blur", min: 0, max: 32, step: 1, format: (v) => `${v.toFixed(0)} px` },
	{ key: "chromaShiftPx", label: "Chroma Shift", min: 0, max: 8, step: 0.5, format: (v) => `${v.toFixed(1)} px` }
];

export function initControls(root: HTMLElement, state: AppState): void {
	root.innerHTML = "";

	// Run/Stop
	const runSection = document.createElement("div");
	runSection.className = "section";
	const runBtn = document.createElement("button");
	runBtn.className = "primary";
	runBtn.textContent = "Run";
	runBtn.addEventListener("click", async () => {
		if (state.running) {
			stop(state);
			runBtn.textContent = "Run";
		} else {
			await run(state);
			runBtn.textContent = "Stop";
		}
	});
	runSection.appendChild(runBtn);
	root.appendChild(runSection);

	// Model toggle
	const modelSection = document.createElement("div");
	modelSection.className = "section";
	const modelRow = document.createElement("div");
	modelRow.className = "row";
	const modelLabel = document.createElement("label");
	modelLabel.textContent = "Model";
	const modelSelect = document.createElement("select");
	const optPose = document.createElement("option");
	optPose.value = "pose";
	optPose.text = "Pose";
	const optSeg = document.createElement("option");
	optSeg.value = "selfieSeg";
	optSeg.text = "Segmentation";
	modelSelect.append(optPose, optSeg);
	modelSelect.value = state.params.model;
	modelSelect.addEventListener("change", () => {
		state.params.model = modelSelect.value as AppState["params"]["model"];
	});
	modelRow.append(modelLabel, modelSelect);
	modelSection.appendChild(modelRow);
	root.appendChild(modelSection);

	// Calibration controls
	const calSection = document.createElement("div");
	calSection.className = "section";
	const calLabel = document.createElement("div");
	calLabel.style.marginBottom = "8px";
	calLabel.textContent = "Calibration (Press C to toggle)";
	calSection.appendChild(calLabel);
	
	const calBtnRow = document.createElement("div");
	calBtnRow.style.display = "flex";
	calBtnRow.style.gap = "8px";
	
	const calToggleBtn = document.createElement("button");
	calToggleBtn.textContent = "Toggle Calibration";
	calToggleBtn.addEventListener("click", () => {
		toggleCalibration(state);
		calToggleBtn.textContent = getCalibrationState().active ? "Exit Calibration" : "Enter Calibration";
	});
	
	const calApplyBtn = document.createElement("button");
	calApplyBtn.textContent = "Apply";
	calApplyBtn.addEventListener("click", () => {
		applyCalibration(state);
	});
	
	const calResetBtn = document.createElement("button");
	calResetBtn.textContent = "Reset";
	calResetBtn.addEventListener("click", () => {
		resetCalibration(state);
	});
	
	const projectorBtn = document.createElement("button");
	projectorBtn.textContent = "Open Projector Window";
	projectorBtn.addEventListener("click", () => {
		const projectorWindow = window.open("", "projector", "width=1280,height=720");
		if (projectorWindow) {
			projectorWindow.document.write(`
				<!DOCTYPE html>
				<html>
				<head>
					<title>Projector Output</title>
					<style>
						body { margin: 0; padding: 0; background: #000; overflow: hidden; }
						canvas { display: block; width: 100vw; height: 100vh; }
					</style>
				</head>
				<body>
					<canvas id="projectorCanvas"></canvas>
					<script>
						const canvas = document.getElementById("projectorCanvas");
						canvas.width = window.innerWidth;
						canvas.height = window.innerHeight;
						
						window.addEventListener("resize", () => {
							canvas.width = window.innerWidth;
							canvas.height = window.innerHeight;
						});
						
						// Listen for frames from parent window
						window.addEventListener("message", (e) => {
							if (e.data.type === "frame" && e.data.imageDataUrl) {
								const ctx = canvas.getContext("2d");
								if (ctx) {
									const img = new Image();
									img.onload = () => {
										ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
									};
									img.src = e.data.imageDataUrl;
								}
							}
						});
					</script>
				</body>
				</html>
			`);
			projectorWindow.document.close();
			
			// Store reference for sending frames
			(state as any).projectorWindow = projectorWindow;
		}
	});
	
	calBtnRow.append(calToggleBtn, calApplyBtn, calResetBtn, projectorBtn);
	calSection.appendChild(calBtnRow);
	root.appendChild(calSection);

	// Sliders
	const sliderSection = document.createElement("div");
	sliderSection.className = "section";
	for (const spec of sliders) {
		const row = document.createElement("div");
		row.className = "row";
		const label = document.createElement("label");
		label.textContent = spec.label;
		const input = document.createElement("input");
		input.type = "range";
		input.min = `${spec.min}`;
		input.max = `${spec.max}`;
		input.step = `${spec.step}`;
		input.value = `${state.params[spec.key] as number}`;
		const valueEl = document.createElement("div");
		valueEl.className = "value";
		const fmt = spec.format ?? ((v: number) => v.toFixed(2));
		valueEl.textContent = fmt(Number(input.value));
		input.addEventListener("input", () => {
			const v = Number(input.value);
			// @ts-expect-error - numeric keys
			state.params[spec.key] = v;
			valueEl.textContent = fmt(v);
		});
		row.append(label, input, valueEl);
		sliderSection.appendChild(row);
	}
	root.appendChild(sliderSection);
}


