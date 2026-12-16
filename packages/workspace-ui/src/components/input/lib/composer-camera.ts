export function startCamera(video: HTMLVideoElement, fail: (message: string) => void) {
  let closed = false;
  let stream: MediaStream | undefined;
  function stop() {
    closed = true;
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
  navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  }).then((camera) => {
    stream = camera;
    if (closed) return stop();
    camera.getVideoTracks()[0]?.addEventListener("ended", () => {
      if (!closed) fail("Camera disconnected. Reconnect it and try again.");
    });
    video.srcObject = camera;
    return video.play();
  }).catch(() => {
    if (!closed) fail("Could not open the camera. Check camera access or attach a file instead.");
  });
  return stop;
}

export function capturePhoto(video: HTMLVideoElement): Promise<File> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context || !canvas.width || !canvas.height) {
      reject(new Error("Camera unavailable."));
      return;
    }
    context.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) resolve(new File([blob], "photo.jpg", { type: blob.type }));
      else reject(new Error("Could not save this photo."));
    }, "image/jpeg", 0.92);
  });
}
