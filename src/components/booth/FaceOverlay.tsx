import { useEffect, useRef } from "react";
import { drawFaceEffect, type FaceEffect } from "../../booth/face/effects";
import { detectFaces, type Face } from "../../booth/face/tracker";

interface FaceOverlayProps {
  effect: FaceEffect;
  /** The live camera <video> (the one used for captures). */
  getVideo: () => HTMLVideoElement | null;
  mirror: boolean;
  /** The live colour filter, so the props get the same look as the photo. */
  cssFilter?: string;
}

/** Longest side of the overlay canvas — plenty for props, light on phones. */
const MAX_SIDE = 720;

/**
 * Draws the face props over the live camera. The canvas has the camera's
 * aspect ratio and uses object-fit: cover, so it lines up with the video
 * exactly, whatever the viewfinder's shape.
 */
export default function FaceOverlay({ effect, getVideo, mirror, cssFilter }: FaceOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    let lastFrameTime = -1;
    let faces: Face[] = [];
    let slow = false;
    let skip = false;

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const canvas = canvasRef.current;
      const video = getVideo();
      if (!canvas || !video || !video.videoWidth) return;

      const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.round(video.videoWidth * scale);
      const h = Math.round(video.videoHeight * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      // Track on each new camera frame. Slow phones track every other frame (props still animate).
      if (video.currentTime !== lastFrameTime && !(slow && (skip = !skip))) {
        lastFrameTime = video.currentTime;
        const t0 = performance.now();
        faces = detectFaces(video) ?? faces;
        slow = performance.now() - t0 > 28;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      drawFaceEffect(ctx, faces, w, h, mirror, effect, {
        image: video,
        width: video.videoWidth,
        height: video.videoHeight,
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [effect, getVideo, mirror]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={cssFilter && cssFilter !== "none" ? { filter: cssFilter } : undefined}
    />
  );
}
