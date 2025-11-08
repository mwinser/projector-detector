import type { Homography } from "./types";

let gl: WebGL2RenderingContext | null = null;
let program: WebGLProgram | null = null;
let vertexBuffer: WebGLBuffer | null = null;
let texture: WebGLTexture | null = null;
let uMatrixLocation: WebGLUniformLocation | null = null;

const vertexShaderSource = `#version 300 es
in vec2 a_position;
in vec2 a_texCoord;
out vec2 v_texCoord;
void main() {
	gl_Position = vec4(a_position, 0.0, 1.0);
	v_texCoord = a_texCoord;
}
`;

const fragmentShaderSource = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform mat3 u_matrix;
out vec4 outColor;
void main() {
	// Apply homography to texture coordinates
	vec3 uv = u_matrix * vec3(v_texCoord, 1.0);
	vec2 texCoord = uv.xy / uv.z;
	
	// Sample texture (clamp to avoid edge artifacts)
	if (texCoord.x >= 0.0 && texCoord.x <= 1.0 && texCoord.y >= 0.0 && texCoord.y <= 1.0) {
		outColor = texture(u_texture, texCoord);
	} else {
		outColor = vec4(0.0, 0.0, 0.0, 1.0);
	}
}
`;

export function initWarp(canvas: HTMLCanvasElement): boolean {
	const glContext = canvas.getContext("webgl2");
	if (!glContext) {
		console.warn("WebGL2 not available, falling back to CPU warping");
		return false;
	}
	gl = glContext;

	// Create shaders
	const vertexShader = createShader(gl.VERTEX_SHADER, vertexShaderSource);
	const fragmentShader = createShader(gl.FRAGMENT_SHADER, fragmentShaderSource);
	if (!vertexShader || !fragmentShader) return false;

	// Create program
	program = gl.createProgram();
	if (!program) return false;
	gl.attachShader(program, vertexShader);
	gl.attachShader(program, fragmentShader);
	gl.linkProgram(program);

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		console.error("Shader link error:", gl.getProgramInfoLog(program));
		return false;
	}

	// Get attribute/uniform locations
	const aPosition = gl.getAttribLocation(program, "a_position");
	const aTexCoord = gl.getAttribLocation(program, "a_texCoord");
	uMatrixLocation = gl.getUniformLocation(program, "u_matrix");

	// Create fullscreen quad
	vertexBuffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
	const vertices = new Float32Array([
		-1, -1,  0, 1,  // bottom-left
		 1, -1,  1, 1,  // bottom-right
		-1,  1,  0, 0,  // top-left
		 1,  1,  1, 0   // top-right
	]);
	gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

	// Set up vertex attributes
	gl.enableVertexAttribArray(aPosition);
	gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 16, 0);
	gl.enableVertexAttribArray(aTexCoord);
	gl.vertexAttribPointer(aTexCoord, 2, gl.FLOAT, false, 16, 8);

	// Create texture
	texture = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

	return true;
}

function createShader(type: number, source: string): WebGLShader | null {
	if (!gl) return null;
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		console.error("Shader compile error:", gl.getShaderInfoLog(shader));
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}

export function warpCanvas(sourceCanvas: HTMLCanvasElement, targetCanvas: HTMLCanvasElement, H: Homography | undefined): void {
	// If no homography, just copy using 2D context
	if (!H) {
		const ctx = targetCanvas.getContext("2d");
		if (ctx) {
			ctx.drawImage(sourceCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
		}
		return;
	}
	
	// We have homography - need WebGL for warping
	// Initialize WebGL if not already done
	if (!gl || !program || !vertexBuffer || !texture || !uMatrixLocation) {
		const initialized = initWarp(targetCanvas);
		if (!initialized) {
			// WebGL init failed - fallback to 2D (no warping)
			const ctx = targetCanvas.getContext("2d");
			if (ctx) {
				ctx.drawImage(sourceCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
			}
			return;
		}
	}

	// Set viewport
	gl.viewport(0, 0, targetCanvas.width, targetCanvas.height);

	// Upload source canvas to texture
	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);

	// Set up program
	gl.useProgram(program);

	// Set homography matrix (convert to column-major for WebGL)
	if (H) {
		const matrix = new Float32Array([
			H[0], H[3], H[6],  // column 0
			H[1], H[4], H[7],  // column 1
			H[2], H[5], H[8]   // column 2
		]);
		gl.uniformMatrix3fv(uMatrixLocation, false, matrix);
	} else {
		// Identity matrix
		const identity = new Float32Array([
			1, 0, 0,
			0, 1, 0,
			0, 0, 1
		]);
		gl.uniformMatrix3fv(uMatrixLocation, false, identity);
	}

	// Bind vertex buffer
	gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);

	// Draw
	gl.clearColor(0, 0, 0, 1);
	gl.clear(gl.COLOR_BUFFER_BIT);
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

