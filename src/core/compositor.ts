import type { AppState } from "./types";
import { warpCanvas } from "./warp";
import { drawCalibrationOverlay, getCalibrationState } from "../ui/calibration";

type RenderInput = {
	video: HTMLVideoElement;
	mask?: ImageBitmap | null;
	landmarks?: Array<{ x: number; y: number }> | null;
	box?: { x: number; y: number; w: number; h: number } | null;
};

// Circular buffer for previous person cutouts (echo trail)
// Increased size for longer trails (120 frames = ~4 seconds at 30fps)
const TRAIL_BUFFER_SIZE = 120;

type TrailEntry = {
	cutout: ImageBitmap;
	centroid: { x: number; y: number } | null;
};

let trailBuffer: TrailEntry[] = [];
let trailIndex = 0;

// Temporary canvases for processing (reused for performance)
let tempCanvas: HTMLCanvasElement | null = null;
let blurCanvas: HTMLCanvasElement | null = null;
let intermediateCanvas: HTMLCanvasElement | null = null;
let intermediateCtx: CanvasRenderingContext2D | null = null;

function getTempCanvas(): HTMLCanvasElement {
	if (!tempCanvas) {
		tempCanvas = document.createElement("canvas");
	}
	return tempCanvas;
}

function getBlurCanvas(): HTMLCanvasElement {
	if (!blurCanvas) {
		blurCanvas = document.createElement("canvas");
	}
	return blurCanvas;
}

// Simple stack blur approximation (or use CSS filter if performance allows)
function applyBlur(srcCtx: CanvasRenderingContext2D, dstCtx: CanvasRenderingContext2D, radius: number): void {
	if (radius <= 0) {
		dstCtx.drawImage(srcCtx.canvas, 0, 0);
		return;
	}
	// Use CSS filter for blur (faster than manual implementation)
	const canvas = srcCtx.canvas;
	dstCtx.save();
	dstCtx.filter = `blur(${radius}px)`;
	dstCtx.drawImage(canvas, 0, 0);
	dstCtx.restore();
}

// Convert image to grayscale
function applyGrayscale(srcCtx: CanvasRenderingContext2D, dstCtx: CanvasRenderingContext2D): void {
	const canvas = srcCtx.canvas;
	const imageData = srcCtx.getImageData(0, 0, canvas.width, canvas.height);
	const data = imageData.data;
	
	// Convert to grayscale using luminance formula
	for (let i = 0; i < data.length; i += 4) {
		const r = data[i];
		const g = data[i + 1];
		const b = data[i + 2];
		// Luminance formula: 0.299*R + 0.587*G + 0.114*B
		const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
		data[i] = gray;     // R
		data[i + 1] = gray; // G
		data[i + 2] = gray; // B
		// Alpha stays the same
	}
	
	dstCtx.putImageData(imageData, 0, 0);
}

// Extract person layer from video frame using mask or pose
async function extractPersonLayer(
	video: HTMLVideoElement,
	mask: ImageBitmap | null,
	landmarks: Array<{ x: number; y: number }> | null,
	box: { x: number; y: number; w: number; h: number } | null,
	outputW: number,
	outputH: number
): Promise<ImageBitmap | null> {
	const temp = getTempCanvas();
	temp.width = outputW;
	temp.height = outputH;
	const ctx = temp.getContext("2d");
	if (!ctx) return null;

	// Clear to transparent
	ctx.clearRect(0, 0, outputW, outputH);

	if (mask) {
		// Use segmentation mask: draw video where mask is white
		ctx.save();
		ctx.globalCompositeOperation = "source-over";
		ctx.drawImage(video, 0, 0, outputW, outputH);
		ctx.globalCompositeOperation = "destination-in";
		ctx.drawImage(mask, 0, 0, outputW, outputH);
		ctx.restore();
	} else if (landmarks && box) {
		// Use pose: create mask from landmarks including head, shoulders, and arms
		// MediaPipe Pose landmark indices:
		// 0: nose, 2: left eye, 5: right eye
		// 7: left ear, 8: right ear
		// 11: left shoulder, 12: right shoulder
		// 13: left elbow, 14: right elbow
		// 15: left wrist, 16: right wrist
		// 23: left hip, 24: right hip
		
		// Draw video frame first (ensure video is ready)
		if (video.readyState >= 2) { // HAVE_CURRENT_DATA or higher
			ctx.drawImage(video, 0, 0, outputW, outputH);
		} else {
			// Video not ready, return null
			return null;
		}
		
		// Find bounding points for head, shoulders, arms, and torso
		const headIndices = [0, 2, 5, 7, 8]; // nose, eyes, ears
		const shoulderIndices = [11, 12];
		const armIndices = [13, 14, 15, 16]; // elbows, wrists
		const hipIndices = [23, 24];
		
		const allRelevantIndices = [...headIndices, ...shoulderIndices, ...armIndices, ...hipIndices];
		const relevantPoints: Array<{ x: number; y: number }> = [];
		for (let i = 0; i < landmarks.length; i++) {
			if (allRelevantIndices.includes(i)) {
				relevantPoints.push(landmarks[i]);
			}
		}
		
		// Create mask on a separate temporary canvas (not the same as temp)
		const maskTemp = document.createElement("canvas");
		maskTemp.width = outputW;
		maskTemp.height = outputH;
		const maskCtx = maskTemp.getContext("2d");
		if (!maskCtx) return null;
		
		maskCtx.clearRect(0, 0, outputW, outputH);
		
		if (relevantPoints.length === 0) {
			// Fallback to box-based ellipse
			const centerX = box.x + box.w / 2;
			const centerY = box.y + box.h / 2;
			const radiusX = box.w / 2;
			const radiusY = box.h / 1.5;
			const gradient = maskCtx.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.max(radiusX, radiusY));
			gradient.addColorStop(0, "rgba(255,255,255,1)");
			gradient.addColorStop(0.7, "rgba(255,255,255,0.8)");
			gradient.addColorStop(1, "rgba(255,255,255,0)");
			maskCtx.fillStyle = gradient;
			maskCtx.beginPath();
			maskCtx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);
			maskCtx.fill();
		} else {
			// Separate head points from body points
			const headPoints: Array<{ x: number; y: number }> = [];
			const bodyPoints: Array<{ x: number; y: number }> = [];
			
			for (let i = 0; i < landmarks.length; i++) {
				if (headIndices.includes(i)) {
					headPoints.push(landmarks[i]);
				} else if (shoulderIndices.includes(i) || armIndices.includes(i) || hipIndices.includes(i)) {
					bodyPoints.push(landmarks[i]);
				}
			}
			
			// Draw both ellipses to combine them
			// Create head ellipse if we have head points
			if (headPoints.length > 0) {
				const headXs = headPoints.map(p => p.x);
				const headYs = headPoints.map(p => p.y);
				const headMinX = Math.min(...headXs);
				const headMaxX = Math.max(...headXs);
				const headMinY = Math.min(...headYs);
				const headMaxY = Math.max(...headYs);
				
				const headWidth = headMaxX - headMinX;
				const headHeight = headMaxY - headMinY;
				const headCenterX = (headMinX + headMaxX) / 2;
				const headCenterY = (headMinY + headMaxY) / 2;
				const headRadiusX = (headWidth / 2) * 1.3;
				const headRadiusY = (headHeight / 2) * 1.8;
				
				// Use solid white fill - destination-in will use the alpha channel
				maskCtx.fillStyle = "white";
				maskCtx.beginPath();
				maskCtx.ellipse(headCenterX, headCenterY, headRadiusX, headRadiusY, 0, 0, Math.PI * 2);
				maskCtx.fill();
			}
			
			// Create body ellipse from shoulders, arms, and hips
			if (bodyPoints.length > 0) {
				const bodyXs = bodyPoints.map(p => p.x);
				const bodyYs = bodyPoints.map(p => p.y);
				const bodyMinX = Math.min(...bodyXs);
				const bodyMaxX = Math.max(...bodyXs);
				const bodyMinY = Math.min(...bodyYs);
				const bodyMaxY = Math.max(...bodyYs);
				
				const bodyWidth = bodyMaxX - bodyMinX;
				const bodyHeight = bodyMaxY - bodyMinY;
				const bodyCenterX = (bodyMinX + bodyMaxX) / 2;
				const bodyCenterY = (bodyMinY + bodyMaxY) / 2;
				const bodyRadiusX = (bodyWidth / 2) * 1.2;
				const bodyRadiusY = (bodyHeight / 2) * 1.1;
				
				// Use solid white fill
				maskCtx.fillStyle = "white";
				maskCtx.beginPath();
				maskCtx.ellipse(bodyCenterX, bodyCenterY, bodyRadiusX, bodyRadiusY, 0, 0, Math.PI * 2);
				maskCtx.fill();
			} else if (headPoints.length === 0) {
				// Fallback: use all relevant points
				const xs = relevantPoints.map(p => p.x);
				const ys = relevantPoints.map(p => p.y);
				const minX = Math.min(...xs);
				const maxX = Math.max(...xs);
				const minY = Math.min(...ys);
				const maxY = Math.max(...ys);
				
				const width = maxX - minX;
				const height = maxY - minY;
				const centerX = (minX + maxX) / 2;
				const centerY = (minY + maxY) / 2;
				const radiusX = (width / 2) * 1.2;
				const radiusY = (height / 2) * 1.15;
				
				const gradient = maskCtx.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.max(radiusX, radiusY));
				gradient.addColorStop(0, "rgba(255,255,255,1)");
				gradient.addColorStop(0.6, "rgba(255,255,255,0.9)");
				gradient.addColorStop(0.85, "rgba(255,255,255,0.7)");
				gradient.addColorStop(1, "rgba(255,255,255,0)");
				
				maskCtx.fillStyle = gradient;
				maskCtx.beginPath();
				maskCtx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);
				maskCtx.fill();
			}
		}
		
		// Apply mask to video using destination-in
		// destination-in keeps only the destination (video) pixels where source (mask) has alpha
		ctx.save();
		ctx.globalCompositeOperation = "destination-in";
		ctx.drawImage(maskTemp, 0, 0, outputW, outputH);
		ctx.restore();
	} else {
		return null;
	}

	return await createImageBitmap(temp);
}

// Compute centroid from bounding box, landmarks, or mask
async function computeCentroid(
	landmarks: Array<{ x: number; y: number }> | null,
	box: { x: number; y: number; w: number; h: number } | null,
	mask: ImageBitmap | null,
	canvasW: number,
	canvasH: number
): Promise<{ x: number; y: number } | null> {
	if (box) {
		return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
	}
	if (landmarks && landmarks.length > 0) {
		// Use hip/shoulder landmarks if available, else average all
		const hipIndices = [23, 24];
		const shoulderIndices = [11, 12];
		const relevant = landmarks.filter((_, i) => 
			hipIndices.includes(i) || shoulderIndices.includes(i)
		);
		const pts = relevant.length > 0 ? relevant : landmarks;
		const sum = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
		return { x: sum.x / pts.length, y: sum.y / pts.length };
	}
	if (mask) {
		// Compute centroid from mask by finding center of mass
		const temp = getTempCanvas();
		temp.width = canvasW;
		temp.height = canvasH;
		const ctx = temp.getContext("2d");
		if (ctx) {
			ctx.drawImage(mask, 0, 0, canvasW, canvasH);
			const imageData = ctx.getImageData(0, 0, canvasW, canvasH);
			const data = imageData.data;
			let sumX = 0, sumY = 0, count = 0;
			for (let y = 0; y < canvasH; y++) {
				for (let x = 0; x < canvasW; x++) {
					const idx = (y * canvasW + x) * 4;
					const alpha = data[idx + 3];
					if (alpha > 128) { // Threshold for "person" pixels
						sumX += x;
						sumY += y;
						count++;
					}
				}
			}
			if (count > 0) {
				return { x: sumX / count, y: sumY / count };
			}
		}
		// Fallback: assume center of canvas
		return { x: canvasW / 2, y: canvasH / 2 };
	}
	return null;
}

export async function render(input: RenderInput, outputCtx: CanvasRenderingContext2D, state: AppState): Promise<void> {
	const { video, mask, landmarks, box } = input;
	const outCanvas = outputCtx.canvas;
	const outW = outCanvas.width;
	const outH = outCanvas.height;

	// Set up intermediate canvas for rendering (before warping)
	if (!intermediateCanvas || intermediateCanvas.width !== outW || intermediateCanvas.height !== outH) {
		intermediateCanvas = document.createElement("canvas");
		intermediateCanvas.width = outW;
		intermediateCanvas.height = outH;
		intermediateCtx = intermediateCanvas.getContext("2d");
	}
	if (!intermediateCtx) return;

	const ctx = intermediateCtx;

	// Clear intermediate canvas
	ctx.fillStyle = "#000";
	ctx.fillRect(0, 0, outW, outH);

	// Extract current person layer
	const personLayer = await extractPersonLayer(video, mask ?? null, landmarks ?? null, box ?? null, outW, outH);
	
	if (!personLayer) {
		// No person detected - still warp the black canvas
		if (intermediateCanvas) {
			warpCanvas(intermediateCanvas, outCanvas, state.calibration);
		}
		return;
	}

	// Compute current centroid
	const currentCentroid = await computeCentroid(landmarks ?? null, box ?? null, mask ?? null, outW, outH);

	// Add to trail buffer
	const trailSize = Math.ceil(state.params.echoTrail * TRAIL_BUFFER_SIZE);
	if (trailSize > 0) {
		// Resize buffer if needed
		if (trailBuffer.length !== trailSize) {
			// Dispose old buffer entries
			for (const old of trailBuffer) {
				if (old?.cutout && "close" in old.cutout) {
					try {
						(old.cutout as any).close();
					} catch {}
				}
			}
			trailBuffer = new Array(trailSize);
			trailIndex = 0;
		}
		
		// Dispose old entry if replacing
		if (trailBuffer[trailIndex]?.cutout && "close" in trailBuffer[trailIndex].cutout) {
			try {
				(trailBuffer[trailIndex].cutout as any).close();
			} catch {}
		}
		
		// Create a copy for the buffer
		const bufferCopy = await createImageBitmap(personLayer);
		trailBuffer[trailIndex] = {
			cutout: bufferCopy,
			centroid: currentCentroid ? { ...currentCentroid } : null
		};
		trailIndex = (trailIndex + 1) % trailSize;
	}

	// Compute delayed centroid for ghost positioning (use older position for delay effect)
	// Delay is proportional to echoTrail - higher echoTrail = more delay
	// Increased delay range: up to 50% of trail back for stronger lag effect
	const delayFrames = Math.floor(state.params.echoTrail * trailSize * 0.5);
	let ghostCentroid = currentCentroid;
	if (delayFrames > 0 && trailSize > 0 && trailBuffer.length > 0) {
		const delayedIdx = (trailIndex - delayFrames + trailSize) % trailSize;
		const delayedEntry = trailBuffer[delayedIdx];
		if (delayedEntry?.centroid) {
			ghostCentroid = delayedEntry.centroid;
		}
	}

	// Draw echo trail (previous cutouts with decreasing alpha)
	// Trail persists longer with slower alpha decay
	if (trailSize > 0 && trailBuffer.length > 0) {
		ctx.save();
		ctx.globalCompositeOperation = "source-over";
		for (let i = 0; i < trailSize; i++) {
			const idx = (trailIndex - 1 - i + trailSize) % trailSize;
			const entry = trailBuffer[idx];
			if (!entry?.cutout) continue;
			
			// Much slower alpha decay for longer persistence
			const age = i / Math.max(trailSize - 1, 1);
			// Use gentler exponential decay for longer-lasting trails
			// Power of 0.8 makes decay much slower
			const alpha = Math.pow(1 - age, 0.8) * 0.6 * state.params.echoTrail;
			if (alpha <= 0.005) continue; // Skip very faint entries
			
			ctx.globalAlpha = alpha;
			ctx.drawImage(entry.cutout, 0, 0, outW, outH);
		}
		ctx.restore();
	}

	// Draw ghost copies around delayed centroid (ghosts lag behind)
	if (ghostCentroid && state.params.ghostCount > 0 && state.params.ghostDistance > 0) {
		const blurTemp = getBlurCanvas();
		blurTemp.width = outW;
		blurTemp.height = outH;
		const blurCtx = blurTemp.getContext("2d");
		
		if (blurCtx) {
			// Prepare grayscale version for ghosts
			const grayTemp = getTempCanvas();
			grayTemp.width = outW;
			grayTemp.height = outH;
			const grayCtx = grayTemp.getContext("2d");
			
			if (grayCtx) {
				// Draw person layer to temp canvas
				grayCtx.drawImage(personLayer, 0, 0, outW, outH);
				
				// Convert to grayscale
				blurCtx.clearRect(0, 0, outW, outH);
				applyGrayscale(grayCtx, blurCtx);
				
				// Apply blur if needed (on the grayscale version)
				if (state.params.blurPx > 0) {
					const blurred = document.createElement("canvas");
					blurred.width = outW;
					blurred.height = outH;
					const blurredCtx = blurred.getContext("2d");
					if (blurredCtx) {
						applyBlur(blurCtx, blurredCtx, state.params.blurPx);
						blurCtx.clearRect(0, 0, outW, outH);
						blurCtx.drawImage(blurred, 0, 0);
					}
				}
			}

			ctx.save();
			ctx.globalCompositeOperation = "lighter"; // Additive blend for glow
			ctx.globalAlpha = state.params.ghostOpacity;

			for (let i = 0; i < state.params.ghostCount; i++) {
				const angle = (Math.PI * 2 * i) / state.params.ghostCount;
				const offsetX = Math.cos(angle) * state.params.ghostDistance;
				const offsetY = Math.sin(angle) * state.params.ghostDistance;
				
				// Draw ghost centered at offset position from delayed centroid (ghosts lag behind)
				ctx.drawImage(
					blurTemp,
					ghostCentroid.x + offsetX - outW / 2,
					ghostCentroid.y + offsetY - outH / 2,
					outW,
					outH
				);
			}
			ctx.restore();
		}
	}

	// Debug: draw person layer faintly to verify extraction works
	// (Remove this after debugging)
	ctx.save();
	ctx.globalAlpha = 0.1;
	ctx.drawImage(personLayer, 0, 0, outW, outH);
	ctx.restore();

	// Don't draw current person layer - only show ghosts and trails
	// Cleanup: dispose the personLayer (we created a copy for the buffer if trailSize > 0)
	if ("close" in personLayer) {
		try {
			(personLayer as any).close();
		} catch {}
	}

	// Draw calibration overlay on intermediate canvas (before warping)
	const calState = getCalibrationState();
	if (calState.active && intermediateCtx) {
		drawCalibrationOverlay(intermediateCtx, state);
	}

	// Warp intermediate canvas to output canvas using homography
	if (intermediateCanvas) {
		warpCanvas(intermediateCanvas, outCanvas, state.calibration);
	}
}


