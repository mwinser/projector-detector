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


