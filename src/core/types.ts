export type Vec2 = { x: number; y: number };
export type Homography = number[]; // 3x3 row-major

export type AppState = {
	videoEl: HTMLVideoElement;
	inputCanvas: HTMLCanvasElement; // processing
	outputCanvas: HTMLCanvasElement; // projector
	running: boolean;
	calibration?: Homography;
	params: {
		model: "pose" | "selfieSeg";
		targetFPS: number;
		echoTrail: number; // 0..1
		ghostOpacity: number; // 0..1
		ghostDistance: number; // px
		ghostCount: number; // integer
		blurPx: number; // px
		chromaShiftPx: number; // px
	};
};


