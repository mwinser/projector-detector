import type { AppState, Vec2, Homography } from "../core/types";
import { computeHomography, saveHomography } from "../core/calibration";
import { initWarp } from "../core/warp";

export type CalibrationState = {
	active: boolean;
	corners: Vec2[]; // TL, TR, BR, BL
	dragging: number | null; // index of corner being dragged
};

let calState: CalibrationState = {
	active: false,
	corners: [],
	dragging: null
};

export function initCalibration(canvas: HTMLCanvasElement, state: AppState): CalibrationState {
	// Initialize corners to canvas bounds
	const w = canvas.width;
	const h = canvas.height;
	calState.corners = [
		{ x: 0, y: 0 },           // TL
		{ x: w, y: 0 },           // TR
		{ x: w, y: h },           // BR
		{ x: 0, y: h }            // BL
	];

	// Set up event handlers
	canvas.addEventListener("mousedown", (e) => handleMouseDown(e, canvas));
	canvas.addEventListener("mousemove", (e) => handleMouseMove(e, canvas));
	canvas.addEventListener("mouseup", () => handleMouseUp());
	canvas.addEventListener("mouseleave", () => handleMouseUp());

	return calState;
}

function handleMouseDown(e: MouseEvent, canvas: HTMLCanvasElement): void {
	if (!calState.active) return;
	
	const rect = canvas.getBoundingClientRect();
	const scaleX = canvas.width / rect.width;
	const scaleY = canvas.height / rect.height;
	const x = (e.clientX - rect.left) * scaleX;
	const y = (e.clientY - rect.top) * scaleY;
	
	// Find closest corner
	let minDist = Infinity;
	let closestIdx = -1;
	for (let i = 0; i < calState.corners.length; i++) {
		const corner = calState.corners[i];
		const dx = corner.x - x;
		const dy = corner.y - y;
		const dist = Math.sqrt(dx * dx + dy * dy);
		if (dist < 30 && dist < minDist) {
			minDist = dist;
			closestIdx = i;
		}
	}
	
	if (closestIdx >= 0) {
		calState.dragging = closestIdx;
		e.preventDefault();
	}
}

function handleMouseMove(e: MouseEvent, canvas: HTMLCanvasElement): void {
	if (!calState.active || calState.dragging === null) return;
	
	const rect = canvas.getBoundingClientRect();
	const scaleX = canvas.width / rect.width;
	const scaleY = canvas.height / rect.height;
	const x = (e.clientX - rect.left) * scaleX;
	const y = (e.clientY - rect.top) * scaleY;
	
	calState.corners[calState.dragging] = { x, y };
}

function handleMouseUp(): void {
	if (calState.dragging !== null) {
		calState.dragging = null;
	}
}

export function toggleCalibration(state: AppState): void {
	calState.active = !calState.active;
	if (calState.active) {
		// Reset corners to canvas bounds when entering calibration
		const canvas = state.outputCanvas;
		const w = canvas.width;
		const h = canvas.height;
		calState.corners = [
			{ x: 0, y: 0 },
			{ x: w, y: 0 },
			{ x: w, y: h },
			{ x: 0, y: h }
		];
	}
}

export function applyCalibration(state: AppState): void {
	if (calState.corners.length !== 4) return;
	
	const canvas = state.outputCanvas;
	const w = canvas.width;
	const h = canvas.height;
	
	// Source points: canvas corners (normalized)
	const src: Vec2[] = [
		{ x: 0, y: 0 },
		{ x: w, y: 0 },
		{ x: w, y: h },
		{ x: 0, y: h }
	];
	
	// Destination points: dragged corners
	const dst = calState.corners;
	
	// Compute homography
	try {
		const H = computeHomography(src, dst);
		state.calibration = H;
		saveHomography(H);
	} catch (e) {
		console.error("Failed to compute homography:", e);
	}
}

export function resetCalibration(state: AppState): void {
	const canvas = state.outputCanvas;
	const w = canvas.width;
	const h = canvas.height;
	calState.corners = [
		{ x: 0, y: 0 },
		{ x: w, y: 0 },
		{ x: w, y: h },
		{ x: 0, y: h }
	];
	state.calibration = undefined;
	saveHomography([1, 0, 0, 0, 1, 0, 0, 0, 1]);
}

export function drawCalibrationOverlay(ctx: CanvasRenderingContext2D, state: AppState): void {
	if (!calState.active) return;
	
	const corners = calState.corners;
	if (corners.length !== 4) return;
	
	ctx.save();
	
	// Draw checkerboard grid
	ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
	ctx.lineWidth = 1;
	const gridSize = 50;
	for (let x = 0; x < ctx.canvas.width; x += gridSize) {
		ctx.beginPath();
		ctx.moveTo(x, 0);
		ctx.lineTo(x, ctx.canvas.height);
		ctx.stroke();
	}
	for (let y = 0; y < ctx.canvas.height; y += gridSize) {
		ctx.beginPath();
		ctx.moveTo(0, y);
		ctx.lineTo(ctx.canvas.width, y);
		ctx.stroke();
	}
	
	// Draw quad outline
	ctx.strokeStyle = "#00ff00";
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(corners[0].x, corners[0].y);
	ctx.lineTo(corners[1].x, corners[1].y);
	ctx.lineTo(corners[2].x, corners[2].y);
	ctx.lineTo(corners[3].x, corners[3].y);
	ctx.closePath();
	ctx.stroke();
	
	// Draw corner handles
	const labels = ["TL", "TR", "BR", "BL"];
	for (let i = 0; i < corners.length; i++) {
		const corner = corners[i];
		const isDragging = calState.dragging === i;
		
		ctx.fillStyle = isDragging ? "#ffff00" : "#00ff00";
		ctx.beginPath();
		ctx.arc(corner.x, corner.y, 8, 0, Math.PI * 2);
		ctx.fill();
		
		ctx.strokeStyle = "#000";
		ctx.lineWidth = 2;
		ctx.stroke();
		
		// Label
		ctx.fillStyle = "#fff";
		ctx.font = "12px monospace";
		ctx.textAlign = "center";
		ctx.fillText(labels[i], corner.x, corner.y - 15);
		ctx.fillText(`(${Math.round(corner.x)}, ${Math.round(corner.y)})`, corner.x, corner.y + 25);
	}
	
	ctx.restore();
}

export function getCalibrationState(): CalibrationState {
	return calState;
}

