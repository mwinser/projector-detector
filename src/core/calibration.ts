import type { Homography, Vec2 } from "./types";

// Direct Linear Transform (DLT) algorithm for homography computation
export function computeHomography(src: Vec2[], dst: Vec2[]): Homography {
	if (src.length !== 4 || dst.length !== 4) {
		throw new Error("Homography requires exactly 4 point pairs");
	}

	// Normalize points for numerical stability
	const srcNorm = normalizePoints(src);
	const dstNorm = normalizePoints(dst);

	// Build the A matrix (8x9)
	const A: number[][] = [];
	for (let i = 0; i < 4; i++) {
		const x = srcNorm[i].x;
		const y = srcNorm[i].y;
		const u = dstNorm[i].x;
		const v = dstNorm[i].y;

		A.push([-x, -y, -1, 0, 0, 0, u * x, u * y, u]);
		A.push([0, 0, 0, -x, -y, -1, v * x, v * y, v]);
	}

	// Solve Ah = 0 using SVD (simplified: use least squares)
	// For 8x9 system, h is the null space
	const h = solveNullSpace(A);

	// Denormalize
	const H = denormalizeHomography(h, srcNorm, dstNorm, src, dst);
	return H;
}

function normalizePoints(points: Vec2[]): Vec2[] {
	const n = points.length;
	let sumX = 0, sumY = 0;
	for (const p of points) {
		sumX += p.x;
		sumY += p.y;
	}
	const cx = sumX / n;
	const cy = sumY / n;

	let distSum = 0;
	for (const p of points) {
		const dx = p.x - cx;
		const dy = p.y - cy;
		distSum += Math.sqrt(dx * dx + dy * dy);
	}
	const scale = Math.sqrt(2) * n / distSum;

	const normalized: Vec2[] = [];
	for (const p of points) {
		normalized.push({
			x: (p.x - cx) * scale,
			y: (p.y - cy) * scale
		});
	}

	return normalized;
}

function solveNullSpace(A: number[][]): number[] {
	// Simplified: use QR decomposition or least squares
	// For 8x9, we want the right singular vector corresponding to smallest singular value
	// Simplified approach: use pseudo-inverse or iterative method
	// Here we use a simple iterative approach
	
	const rows = A.length;
	const cols = 9;
	
	// Initialize h
	let h = new Array(cols).fill(1);
	
	// Iterative refinement (simplified)
	for (let iter = 0; iter < 100; iter++) {
		const Ah = new Array(rows).fill(0);
		for (let i = 0; i < rows; i++) {
			for (let j = 0; j < cols; j++) {
				Ah[i] += A[i][j] * h[j];
			}
		}
		
		// Update h to minimize ||Ah||
		const newH = new Array(cols).fill(0);
		for (let j = 0; j < cols; j++) {
			for (let i = 0; i < rows; i++) {
				newH[j] -= A[i][j] * Ah[i];
			}
		}
		
		// Normalize
		const norm = Math.sqrt(newH.reduce((sum, v) => sum + v * v, 0));
		if (norm < 1e-10) break;
		for (let j = 0; j < cols; j++) {
			h[j] = newH[j] / norm;
		}
	}
	
	return h;
}

function denormalizeHomography(
	h: number[],
	srcNorm: Vec2[],
	dstNorm: Vec2[],
	src: Vec2[],
	dst: Vec2[]
): Homography {
	// Compute normalization transforms
	const srcN = normalizePoints(src);
	const dstN = normalizePoints(dst);
	
	// Get normalization matrices
	const srcMean = { x: 0, y: 0 };
	const dstMean = { x: 0, y: 0 };
	for (let i = 0; i < 4; i++) {
		srcMean.x += src[i].x;
		srcMean.y += src[i].y;
		dstMean.x += dst[i].x;
		dstMean.y += dst[i].y;
	}
	srcMean.x /= 4;
	srcMean.y /= 4;
	dstMean.x /= 4;
	dstMean.y /= 4;
	
	let srcDist = 0, dstDist = 0;
	for (let i = 0; i < 4; i++) {
		const dxs = src[i].x - srcMean.x;
		const dys = src[i].y - srcMean.y;
		const dxd = dst[i].x - dstMean.x;
		const dyd = dst[i].y - dstMean.y;
		srcDist += Math.sqrt(dxs * dxs + dys * dys);
		dstDist += Math.sqrt(dxd * dxd + dyd * dyd);
	}
	const srcScale = Math.sqrt(2) * 4 / srcDist;
	const dstScale = Math.sqrt(2) * 4 / dstDist;
	
	// Build normalization matrices
	const T1 = [
		1/srcScale, 0, -srcMean.x/srcScale,
		0, 1/srcScale, -srcMean.y/srcScale,
		0, 0, 1
	];
	const T2 = [
		dstScale, 0, dstMean.x,
		0, dstScale, dstMean.y,
		0, 0, 1
	];
	
	// H = T2^-1 * H_norm * T1
	// Simplified: multiply matrices
	const Hnorm = [
		h[0], h[1], h[2],
		h[3], h[4], h[5],
		h[6], h[7], h[8]
	];
	
	// Multiply: T2 * Hnorm * T1^-1
	const H = multiply3x3(multiply3x3(T2, Hnorm), invert3x3(T1));
	
	return H;
}

function multiply3x3(a: number[], b: number[]): number[] {
	return [
		a[0]*b[0] + a[1]*b[3] + a[2]*b[6],
		a[0]*b[1] + a[1]*b[4] + a[2]*b[7],
		a[0]*b[2] + a[1]*b[5] + a[2]*b[8],
		a[3]*b[0] + a[4]*b[3] + a[5]*b[6],
		a[3]*b[1] + a[4]*b[4] + a[5]*b[7],
		a[3]*b[2] + a[4]*b[5] + a[5]*b[8],
		a[6]*b[0] + a[7]*b[3] + a[8]*b[6],
		a[6]*b[1] + a[7]*b[4] + a[8]*b[7],
		a[6]*b[2] + a[7]*b[5] + a[8]*b[8]
	];
}

function invert3x3(m: number[]): number[] {
	const det = m[0]*(m[4]*m[8] - m[5]*m[7]) - m[1]*(m[3]*m[8] - m[5]*m[6]) + m[2]*(m[3]*m[7] - m[4]*m[6]);
	const invDet = 1 / det;
	return [
		(m[4]*m[8] - m[5]*m[7]) * invDet,
		(m[2]*m[7] - m[1]*m[8]) * invDet,
		(m[1]*m[5] - m[2]*m[4]) * invDet,
		(m[5]*m[6] - m[3]*m[8]) * invDet,
		(m[0]*m[8] - m[2]*m[6]) * invDet,
		(m[2]*m[3] - m[0]*m[5]) * invDet,
		(m[3]*m[7] - m[4]*m[6]) * invDet,
		(m[1]*m[6] - m[0]*m[7]) * invDet,
		(m[0]*m[4] - m[1]*m[3]) * invDet
	];
}

export function applyHomography(H: Homography, x: number, y: number): Vec2 {
	const w = H[6] * x + H[7] * y + H[8];
	if (Math.abs(w) < 1e-10) {
		return { x: 0, y: 0 };
	}
	return {
		x: (H[0] * x + H[1] * y + H[2]) / w,
		y: (H[3] * x + H[4] * y + H[5]) / w
	};
}

// Load homography from localStorage
export function loadHomography(): Homography | null {
	try {
		const stored = localStorage.getItem("doppelganger_homography");
		if (!stored) return null;
		const H = JSON.parse(stored) as number[];
		if (H.length === 9) return H;
	} catch {}
	return null;
}

// Save homography to localStorage
export function saveHomography(H: Homography): void {
	try {
		localStorage.setItem("doppelganger_homography", JSON.stringify(H));
	} catch {}
}


