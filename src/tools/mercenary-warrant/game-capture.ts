export type CropArea = { x: number; y: number; width: number; height: number };
export type SavedCrop = { area: CropArea; width: number; height: number };

export async function connectGameWindow(video: HTMLVideoElement, stream: MediaStream) {
  video.muted = true;
  video.srcObject = stream;
  let timeout: number | undefined;
  try {
    await Promise.race([
      video.play(),
      new Promise<never>((_, reject) => {
        timeout = window.setTimeout(() => reject(new Error('Window capture timed out')), 8000);
      }),
    ]);
    if (!video.videoWidth || !video.videoHeight) throw new Error('No video frame available');
  } finally {
    window.clearTimeout(timeout);
  }
}

export function disconnectGameWindow(video: HTMLVideoElement) {
  if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach(track => track.stop());
  video.srcObject = null;
}

export function captureGameFrame(video: HTMLVideoElement) {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error('No video frame available');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create capture canvas');
  context.drawImage(video, 0, 0);
  return canvas;
}

export function savedArea(crop: SavedCrop | undefined, frame: { width: number; height: number }) {
  return crop?.width === frame.width && crop.height === frame.height ? crop.area : undefined;
}

export function cropGameFrame(frame: HTMLCanvasElement, area: CropArea): Promise<File> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(area.width * frame.width);
    canvas.height = Math.round(area.height * frame.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not crop this capture');
    context.drawImage(frame, area.x * frame.width, area.y * frame.height,
      area.width * frame.width, area.height * frame.height, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (blob) resolve(new File([blob], 'mercenary-panel.png', { type: 'image/png' }));
      else reject(new Error('Could not crop this capture'));
    }, 'image/png');
  });
}
