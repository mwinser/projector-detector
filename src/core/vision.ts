import type { PoseLandmarker, ImageSegmenter, FilesetResolver } from "@mediapipe/tasks-vision";

// Local shape for landmark points (pixel space)
export type PosePoint = { x: number; y: number };

export type PoseResult = {
	landmarks: PosePoint[] | null;
	box?: { x: number; y: number; w: number; h: number } | null;
};

export type SegmentationResult = {
	maskBitmap: ImageBitmap | null;
};

type VisionDeps = {
	files: FilesetResolver | null;
	pose: PoseLandmarker | null;
	seg: ImageSegmenter | null;
	selfie: any | null; // MediaPipe Solutions SelfieSegmentation
};

const MEDIAPIPE_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const POSE_MODEL_URL =
	"https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";
// Use the correct model URL format from MediaPipe documentation
const SEG_MODEL_URLS = [
	"https://storage.googleapis.com/mediapipe-assets/deeplabv3.tflite?generation=1661875711618421",
	"https://storage.googleapis.com/mediapipe-assets/deeplabv3.tflite"
];

let deps: VisionDeps = { files: null, pose: null, seg: null, selfie: null };

export async function ensurePose(): Promise<PoseLandmarker> {
	if (deps.pose) return deps.pose;
	const vision = await import("@mediapipe/tasks-vision");
	if (!deps.files) {
		deps.files = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
	}
	deps.pose = await vision.PoseLandmarker.createFromOptions(deps.files, {
		baseOptions: { modelAssetPath: POSE_MODEL_URL },
		runningMode: "VIDEO",
		numPoses: 1,
		minPoseDetectionConfidence: 0.4,
		minPosePresenceConfidence: 0.4,
		minTrackingConfidence: 0.4,
		outputSegmentationMasks: false
	});
	return deps.pose;
}

export async function ensureSeg(): Promise<ImageSegmenter> {
	if (deps.seg) return deps.seg;
	const vision = await import("@mediapipe/tasks-vision");
	if (!deps.files) {
		deps.files = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
	}
	let lastErr: unknown = null;
	for (const url of SEG_MODEL_URLS) {
		try {
			deps.seg = await vision.ImageSegmenter.createFromOptions(deps.files, {
				baseOptions: { modelAssetPath: url },
				runningMode: "VIDEO",
				outputCategoryMask: true,
				outputConfidenceMasks: false
			});
			console.log(`Successfully loaded segmentation model from: ${url}`);
			return deps.seg;
		} catch (e) {
			console.warn(`Failed to load segmentation model from ${url}:`, e);
			lastErr = e;
			deps.seg = null;
			continue;
		}
	}
	throw lastErr ?? new Error("Failed to initialize ImageSegmenter with any provided model URLs");
}

async function ensureSelfieSolution(): Promise<any> {
	if (deps.selfie) return deps.selfie;
	const mod: any = await import("@mediapipe/selfie_segmentation");
	const SelfieSegmentation = mod.SelfieSegmentation || mod.default || mod;
	const selfie = new SelfieSegmentation({
		locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1/${file}`
	});
	await selfie.setOptions({ modelSelection: 1 });
	deps.selfie = selfie;
	return selfie;
}

export async function estimatePose(video: HTMLVideoElement, tsMs: number, drawTarget: HTMLCanvasElement): Promise<PoseResult> {
	const pose = await ensurePose();
	// @ts-ignore - PoseLandmarker accepts HTMLVideoElement
	const result = pose.detectForVideo(video, tsMs);
	const landmarks = result.landmarks?.[0] ?? null;
	if (!landmarks) return { landmarks: null, box: null };

	// Map normalized points from square infer canvas back to drawTarget pixels
	const pts: PosePoint[] = [];
	const outW = drawTarget.width;
	const outH = drawTarget.height;
	for (const p of landmarks) {
		const x = p.x * outW;
		const y = p.y * outH;
		pts.push({ x, y });
	}
	// Rough box from shoulders and hips if present
	let box: PoseResult["box"] = null;
	const shoulderIdx = [11, 12];
	const hipIdx = [23, 24];
	if (pts[shoulderIdx[0]] && pts[shoulderIdx[1]] && pts[hipIdx[0]] && pts[hipIdx[1]]) {
		const xs = [pts[shoulderIdx[0]].x, pts[shoulderIdx[1]].x, pts[hipIdx[0]].x, pts[hipIdx[1]].x];
		const ys = [pts[shoulderIdx[0]].y, pts[shoulderIdx[1]].y, pts[hipIdx[0]].y, pts[hipIdx[1]].y];
		const minx = Math.min(...xs);
		const maxx = Math.max(...xs);
		const miny = Math.min(...ys);
		const maxy = Math.max(...ys);
		box = { x: minx, y: miny, w: maxx - minx, h: maxy - miny };
	}
	return { landmarks: pts, box };
}

export async function segmentPerson(video: HTMLVideoElement, tsMs: number): Promise<SegmentationResult> {
	// Try Tasks API first, fall back to Solutions API if it fails
	try {
		const seg = await ensureSeg();
		// @ts-ignore - ImageSegmenter accepts HTMLVideoElement
		const result = seg.segmentForVideo(video, tsMs);
		// result.categoryMask is a Mask with getAsImageBitmap()
		const mask = (result as any).categoryMask;
		if (!mask) return { maskBitmap: null };
		const bmp: ImageBitmap = await mask.getAsImageBitmap();
		return { maskBitmap: bmp };
	} catch {
		// Fall back to Solutions API
		const selfie = await ensureSelfieSolution();
		const off = document.createElement("canvas");
		const w = video.videoWidth || 1280;
		const h = video.videoHeight || 720;
		off.width = w;
		off.height = h;
		const ctx = off.getContext("2d");
		if (!ctx) return { maskBitmap: null };
		
		return await new Promise<SegmentationResult>((resolve) => {
			selfie.onResults(async (res: any) => {
				ctx.clearRect(0, 0, w, h);
				if (res.segmentationMask) {
					ctx.drawImage(res.segmentationMask, 0, 0, w, h);
					const bmp = await createImageBitmap(off);
					resolve({ maskBitmap: bmp });
				} else {
					resolve({ maskBitmap: null });
				}
			});
			selfie.send({ image: video });
		});
	}
}


