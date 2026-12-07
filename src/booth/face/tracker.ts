/**
 * Face tracking for the "Face fun" filters (puppy ears, shades, crowns…).
 *
 * Uses Google's MediaPipe Face Landmarker, which runs entirely on the device:
 * camera frames never leave the phone. The library (~15 MB wasm, gzipped much
 * smaller) and the face model (~4 MB) are only downloaded the first time
 * someone turns on a face filter, then cached by the browser.
 */
import type { FaceLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";

/** Keep in sync with the installed @mediapipe/tasks-vision version (package.json). */
const VERSION = "1.3.0";
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

/** One face = 478 points, normalized (0–1) to the camera frame. */
export type Face = NormalizedLandmark[];

let loading: Promise<FaceLandmarker> | null = null;
let ready: FaceLandmarker | null = null;
let lastTimestamp = 0;

/** Downloads + starts the tracker (once). Safe to call many times. */
export function loadFaceTracker(): Promise<FaceLandmarker> {
  if (!loading) {
    loading = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const files = await FilesetResolver.forVisionTasks(WASM_BASE);
      const make = (delegate: "GPU" | "CPU") =>
        FaceLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: "VIDEO",
          numFaces: 4, // group shots
        });
      let landmarker: FaceLandmarker;
      try {
        landmarker = await make("GPU");
      } catch {
        landmarker = await make("CPU"); // older phones / no WebGL2
      }
      ready = landmarker;
      return landmarker;
    })().catch((e) => {
      loading = null; // allow a retry (e.g. after reconnecting)
      throw e;
    });
  }
  return loading;
}

export const faceTrackerReady = () => ready !== null;

/** Finds the faces in the video's current frame (null if the tracker or video isn't ready). */
export function detectFaces(video: HTMLVideoElement | null): Face[] | null {
  if (!ready || !video || video.readyState < 2 || !video.videoWidth) return null;
  // Timestamps must always increase, even when two calls land in the same millisecond.
  const ts = Math.max(performance.now(), lastTimestamp + 1);
  lastTimestamp = ts;
  try {
    return ready.detectForVideo(video, ts).faceLandmarks;
  } catch {
    return null;
  }
}
