import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Camera,
  Check,
  Download,
  LoaderCircle,
  Moon,
  RotateCcw,
  Share2,
  Square,
  Sun,
  SwitchCamera,
  Lock,
  Timer,
  UserRound,
  Zap,
} from "lucide-react";
import type { BoothConfig, Design, PlacedSticker } from "../../booth/types";
import { EXPORT_SCALE, getFrame, normalizeCount } from "../../booth/config/frames";
import { DEFAULT_FILTER_ID, getFilter } from "../../booth/config/filters";
import { ensureFonts } from "../../booth/config/fonts";
import { DEFAULT_STICKER_SIZE, getSticker } from "../../booth/config/stickers";
import { preloadStickerImages } from "../../booth/render/stickerImages";
import { preloadBrandMarks } from "../../booth/render/brandMark";
import { resolveLook } from "../../booth/render/look";
import { formatDateStamp } from "../../booth/render/layers";
import { makeThumb } from "../../booth/render/renderLook";
import { composeDesign, looksBlank } from "../../booth/render/compose";
import { createCanvas } from "../../booth/render/canvas";
import {
  canShareFiles,
  canvasToBlob,
  downloadBlob,
  exportFilename,
  isIOSDevice,
  shareBlob,
} from "../../booth/render/export";
import { boothPalette, type BoothPalette } from "../../booth/ui";
import { useCamera, type Facing } from "../../hooks/useCamera";
import { useBoothSession } from "../../hooks/useBoothSession";
import { useProcessedShots } from "../../hooks/useProcessedShots";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useElementSize } from "../../hooks/useElementSize";
import Viewfinder from "../booth/Viewfinder";
import Logo from "../layout/Logo";
import { BRAND } from "../../brand";
import FilterPicker from "../booth/FilterPicker";
import FacePicker from "../booth/FacePicker";
import FaceOverlay from "../booth/FaceOverlay";
import { bakeFaceEffect, getFaceEffect, loadFaceArt, NO_FACE_EFFECT } from "../../booth/face/effects";
import { detectFaces, faceTrackerReady, loadFaceTracker } from "../../booth/face/tracker";
import StripEditor from "../booth/StripEditor";
import EditPanel from "../booth/EditPanel";
import SavePreview from "../booth/SavePreview";
import DuoInvite from "../booth/DuoInvite";
import PassSend from "../booth/PassSend";
import { cropHalf, halfAspect, PassError, type PassMode } from "../../pass/client";
import { clearSession, saveSession, type RestoredSession } from "../../booth/persist";
import type { DuoSession } from "../../duo/useDuoSession";
import { combineSideBySide, decodeFrame, encodeFrame, grabVideoFrame, type DuoMessage } from "../../duo/protocol";

interface BoothPageProps {
  dark: boolean;
  onToggleDark: () => void;
  config: BoothConfig;
  onBack: () => void;
  onHome: () => void;
  /** Long-distance duo session (host or guest). */
  duo?: DuoSession;
  /** Camera already started while connecting (duo guest). */
  initialStream?: MediaStream | null;
  /** "Duo, take turns" session. */
  pass?: PassMode;
  /** Photos that already exist (reopening a finished take-turns strip). */
  initialShots?: HTMLCanvasElement[];
  /** Filter to start with (take turns: the first person's pick). */
  initialLook?: { filterId: string; intensity: number };
  /** Save the session on this device under this key, so a refresh doesn't lose it. */
  persistKey?: string;
  /** Session restored after a refresh. */
  restored?: RestoredSession | null;
}

/** Countdown options in seconds. 0 = no timer: every tap captures instantly. */
const TIMERS = [0, 3, 5, 10];
const TIMER_KEY = `${BRAND.slug}.timer`;

function loadTimer(): number {
  try {
    const v = Number(localStorage.getItem(TIMER_KEY));
    return TIMERS.includes(v) && localStorage.getItem(TIMER_KEY) !== null ? v : 3;
  } catch {
    return 3;
  }
}

/** Side-by-side edit layout on laptops/desktops and on any landscape screen wide enough. */
const WIDE_LAYOUT = "(min-width: 1024px), (orientation: landscape) and (min-width: 640px)";

const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * Two phases:
 *  - shoot: live viewfinder with filter, countdown + flash, per-photo retake
 *  - edit:  composed strip preview, filter/theme/stickers/text, download & share
 */
export default function BoothPage({
  dark,
  onToggleDark,
  config,
  onBack,
  onHome,
  duo,
  initialStream,
  pass,
  initialShots,
  initialLook,
  persistKey,
  restored,
}: BoothPageProps) {
  const isFirst = pass?.role === "first";
  const isSecond = pass?.role === "second";
  const isDone = pass?.role === "done";
  const isHost = duo?.role === "host";
  const isGuest = duo?.role === "guest";
  const connected = duo?.status === "connected";
  const p = boothPalette(dark);
  const frame = getFrame(config.frameId);
  const count = normalizeCount(frame, config.count);
  const layout = useMemo(() => frame.build(count), [frame, count]);
  const totalShots = layout.slots.length;

  const [sessionDate] = useState(() => new Date());
  const dateText = formatDateStamp(sessionDate);

  const [phase, setPhase] = useState<"shoot" | "edit">(
    () => restored?.phase ?? duo?.hello?.phase ?? (isDone ? "edit" : "shoot"),
  );
  const [facing, setFacing] = useState<Facing>("user");
  const [timer, setTimerState] = useState(loadTimer);
  const setTimer = (t: number) => {
    setTimerState(t);
    try {
      localStorage.setItem(TIMER_KEY, String(t)); // remember the choice
    } catch {
      /* private mode — fine */
    }
  };
  const instant = timer === 0;
  const [retakeIndex, setRetakeIndex] = useState<number | null>(
    () => restored?.retakeIndex ?? duo?.hello?.retakeIndex ?? null,
  );
  const [design, setDesign] = useState<Design>(() => restored?.design ?? {
    frameId: frame.id,
    count,
    themeId: frame.lockedTheme ?? config.themeId,
    filterId: duo?.hello?.filterId ?? initialLook?.filterId ?? DEFAULT_FILTER_ID,
    intensity: duo?.hello?.intensity ?? initialLook?.intensity ?? 1,
    caption: frame.defaultCaption,
    captionFontId: frame.defaultFont ?? "bold-sans",
    footer: "",
    dateStamp: false,
  });
  const [stickers, setStickers] = useState<PlacedSticker[]>(() => restored?.stickers ?? []);
  const [selectedSticker, setSelectedSticker] = useState<string | null>(null);
  const [liveThumb, setLiveThumb] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"download" | "share" | null>(null);
  /** Phone fallback: full-screen photo to long-press → Save to Photos. */
  const [saveFallback, setSaveFallback] = useState<Blob | null>(null);
  /** Phones: PNG rendered ahead of time, so the share sheet opens instantly on tap. */
  const [prepared, setPrepared] = useState<{ blob: Blob; source: unknown } | null>(null);
  const isPhone = useMediaQuery("(pointer: coarse)");
  const [ios] = useState(isIOSDevice);

  // Duo keeps the camera on while editing too, so the live call never drops.
  const camera = useCamera(phase === "shoot" || !!duo, facing, initialStream);

  /* ── face fun: props that follow your face (tracked on this device) ── */
  const [faceFxId, setFaceFxId] = useState(NO_FACE_EFFECT);
  const [faceStatus, setFaceStatus] = useState<"idle" | "loading" | "ready">("idle");
  const faceFx = getFaceEffect(faceFxId);
  const faceOn = faceFx.id !== NO_FACE_EFFECT && faceStatus === "ready";
  const chooseFace = (id: string) => {
    setFaceFxId(id);
    const fx = getFaceEffect(id);
    if (fx.id === NO_FACE_EFFECT) return;
    if (!faceTrackerReady()) setFaceStatus("loading");
    Promise.all([loadFaceTracker(), loadFaceArt(fx)])
      .then(() => setFaceStatus("ready"))
      .catch(() => {
        setFaceStatus("idle");
        setFaceFxId(NO_FACE_EFFECT);
        setToast("Face filters couldn't load. Check your internet and try again.");
      });
  };
  /** My camera frame, with the face props drawn in (exactly like the preview). */
  const { capture: captureRaw, getVideo: getCameraVideo, mirror: cameraMirror } = camera;
  const captureLocal = useCallback(() => {
    const c = captureRaw();
    if (c && faceOn) bakeFaceEffect(c, detectFaces(getCameraVideo()), cameraMirror, faceFx);
    return c;
  }, [captureRaw, getCameraVideo, cameraMirror, faceOn, faceFx]);

  /* ── long-distance duo ── */
  const duoSend = duo?.send;
  const remoteVideo = useRef<HTMLVideoElement | null>(null);
  const attachRemote = useCallback((el: HTMLVideoElement | null) => {
    remoteVideo.current = el;
  }, []);
  const snapSeq = useRef(0);
  /**
   * Host capture: tell the friend to snap, grab my frame, wait for theirs
   * (fallback: their live video), join side by side, and send the result back.
   */
  const captureDuo = useCallback(
    async (index: number) => {
      if (!duo) return null;
      const id = ++snapSeq.current;
      duo.send({ type: "snap", id, index });
      const mine = captureLocal();
      if (!mine) return null;
      let theirs = await duo.waitForFrame(id, 5000);
      if (!theirs && remoteVideo.current) theirs = grabVideoFrame(remoteVideo.current, duo.remoteMirror);
      if (!theirs) return null;
      const slot = layout.slots[index];
      const combined = combineSideBySide(mine, theirs, slot.w / slot.h);
      encodeFrame(combined)
        .then((data) => duo.send({ type: "shot", index, data }))
        .catch(() => {});
      return combined;
    },
    [duo, captureLocal, layout],
  );
  /* ── take turns, person B: join the friend's saved half with my live capture ── */
  const [restoredHalves] = useState(
    () => new Map((restored?.ownShots ?? []).flatMap((c, i) => (c ? [[i, c] as const] : []))),
  );
  const myHalves = useRef(restoredHalves);
  const partner = pass?.role === "second" ? pass.partner : null;
  const captureSecond = useCallback(
    (index: number) => {
      const mine = captureLocal();
      if (!mine || !partner?.[index]) return null;
      myHalves.current.set(index, mine);
      const slot = layout.slots[index];
      return combineSideBySide(partner[index], mine, slot.w / slot.h);
    },
    [captureLocal, partner, layout],
  );
  const partnerUrls = useMemo(() => partner?.map((c) => c.toDataURL("image/jpeg", 0.9)) ?? [], [partner]);

  const session = useBoothSession(
    totalShots,
    isHost ? captureDuo : isSecond ? captureSecond : captureLocal,
    restored?.shots ?? initialShots,
  );
  const filter = getFilter(design.filterId);
  const look = useMemo(
    () => resolveLook(getFilter(design.filterId), design.intensity),
    [design.filterId, design.intensity],
  );
  const processed = useProcessedShots(session.shots, layout, look, phase === "edit", sessionDate);

  const updateDesign = (patch: Partial<Design>) => setDesign((d) => ({ ...d, ...patch }));
  /** Filter changes while shooting are shared live with the duo friend. */
  const changeFilter = (patch: { filterId?: string; intensity?: number }) => {
    const next = { filterId: patch.filterId ?? design.filterId, intensity: patch.intensity ?? design.intensity };
    updateDesign(next);
    if (duo && phase === "shoot") duo.send({ type: "filter", ...next });
  };

  /* ── responsive edit layout ── */
  const wide = useMediaQuery(WIDE_LAYOUT);
  const [previewRef, previewSize] = useElementSize<HTMLElement>();

  /* ── toast auto-hide ── */
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  /* ── live thumbnails for the filter picker (refreshed from the camera) ── */
  const { stream, getVideo, mirror } = camera;
  useEffect(() => {
    if (phase !== "shoot" || !stream) return;
    const grab = () => {
      const v = getVideo();
      if (v && v.videoWidth) setLiveThumb(makeThumb(v, v.videoWidth, v.videoHeight, 140, mirror));
    };
    const first = setTimeout(grab, 500);
    const every = setInterval(grab, 1500);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [phase, stream, getVideo, mirror]);

  const trayThumbs = useMemo(
    () => session.shots.map((s) => (s ? makeThumb(s.canvas, s.canvas.width, s.canvas.height, 120) : null)),
    [session.shots],
  );
  const editThumb = trayThumbs.find(Boolean) ?? null;

  /* ── shooting ── */
  const remaining = session.shots.flatMap((s, i) => (s ? [] : [i]));
  const taken = totalShots - remaining.length;
  const allTaken = remaining.length === 0;
  const viewIndex = session.activeIndex ?? retakeIndex ?? (allTaken ? 0 : remaining[0]);

  const runShoot = async (indices: number[]) => {
    const result = await session.shoot(indices, timer);
    if (result === "camera-not-ready") setToast("Camera isn't ready yet — try again in a sec.");
    if (result === "complete") {
      setRetakeIndex(null);
      setPhase("edit");
    }
  };

  const onShutter = () => {
    if (isGuest) {
      if (connected && !session.running) duo.send({ type: "shutter" });
      return;
    }
    if (duo && !connected) return setToast("Wait for your friend to join first.");
    if (session.running) {
      // Countdown mode: tapping again stops the sequence. Instant mode: ignore double taps.
      if (!instant) session.cancel();
      return;
    }
    if (retakeIndex !== null) return void runShoot([retakeIndex]);
    if (allTaken) return setPhase("edit");
    // Instant mode = one photo per tap. Countdown mode = shoots all remaining photos in a row.
    void runShoot(instant ? [remaining[0]] : remaining);
  };

  // Spacebar / Enter = shutter on laptops (ignored while typing).
  const shutterRef = useRef(onShutter);
  useEffect(() => {
    shutterRef.current = onShutter;
  });
  useEffect(() => {
    if (phase !== "shoot") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName))) return;
      if (e.code === "Space" || e.key === "Enter") {
        e.preventDefault();
        shutterRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  const retakeFromEdit = (i: number) => {
    if (isDone) return setToast("This strip is finished — you can still decorate and save it.");
    if (isGuest) {
      duo.send({ type: "retake", index: i });
      return;
    }
    setSelectedSticker(null);
    setRetakeIndex(i);
    setPhase("shoot");
  };

  const leave = (go: () => void) => {
    if (isDone || !session.shots.some(Boolean) || window.confirm("Leave the booth? Your photos will be lost.")) {
      session.cancel();
      if (persistKey) void clearSession(persistKey);
      go();
    }
  };

  const startOver = () => {
    if (isGuest) return setToast("Only the person who sent the invite can start over.");
    if (isDone) return setToast("This strip is finished — you can still decorate and save it.");
    if (!window.confirm("Start over with new photos?")) return;
    session.reset();
    duo?.send({ type: "reset" });
    setStickers([]);
    setRetakeIndex(null);
    setPhase("shoot");
  };

  /* ── take turns, person B: send my halves once all photos are taken ── */
  const [passUpload, setPassUpload] = useState<"idle" | "sending" | "sent" | "error" | "claimed">("idle");
  const [serverDeleted, setServerDeleted] = useState(false);
  const [uploadTry, setUploadTry] = useState(0);
  const sentShots = useRef<unknown>(null);
  const submitSecond = pass?.role === "second" ? pass.submit : null;
  useEffect(() => {
    if (!submitSecond || serverDeleted || phase !== "edit" || !allTaken) return;
    if (sentShots.current === session.shots) return;
    sentShots.current = session.shots;
    const halves = layout.slots.map((slot, i) => cropHalf(myHalves.current.get(i)!, slot.w / slot.h));
    Promise.resolve()
      .then(() => {
        setPassUpload("sending");
        return submitSecond(halves);
      })
      .then(() => {
        setPassUpload("sent");
        setToast("Sent! Your friend can open the same link to get the finished strip.");
      })
      .catch((e) => {
        if (e instanceof PassError && e.kind === "claimed") return setPassUpload("claimed");
        sentShots.current = null; // allow a retry
        setPassUpload("error");
      });
  }, [submitSecond, serverDeleted, phase, allTaken, session.shots, layout, uploadTry]);

  /** Wipe this take-turns strip from the server now (both people lose the link). */
  const removeFromServer = async () => {
    if (pass?.role !== "second" && pass?.role !== "done") return;
    if (!window.confirm("Delete these photos now? The link will stop working for both of you — save your copy first."))
      return;
    try {
      await pass.remove();
      setServerDeleted(true);
      setToast("Deleted. Only the copies you saved remain.");
    } catch {
      setToast("Couldn't delete right now — check your internet and try again.");
    }
  };
  const canDeleteFromServer = !serverDeleted && (isDone || (isSecond && passUpload === "sent"));

  /* ── take turns, person A: the link made for these exact photos (kept across refresh) ── */
  const [savedLink, setSavedLink] = useState<{ key: string; url: string } | null>(() => restored?.link ?? null);

  /* ── take turns, person A: my half of each photo, for the send screen ── */
  const firstHalves = useMemo(() => {
    if (!isFirst || !allTaken) return null;
    const canvases = session.shots.map((s, i) => {
      const slot = layout.slots[i];
      return cropHalf(s!.canvas, slot.w / slot.h);
    });
    return {
      canvases,
      urls: canvases.map((c) => c.toDataURL("image/jpeg", 0.85)),
      aspects: layout.slots.map((slot) => halfAspect(slot.w / slot.h)),
      key: session.shots.map((s) => s?.id).join("|"),
    };
  }, [isFirst, allTaken, session.shots, layout]);

  /* ── survive a page refresh: save the session on this device (debounced) ── */
  useEffect(() => {
    if (!persistKey) return;
    const t = setTimeout(() => {
      void saveSession(persistKey, {
        design,
        stickers,
        phase,
        retakeIndex,
        shots: session.shots,
        ownShots: isSecond ? layout.slots.map((_, i) => myHalves.current.get(i) ?? null) : undefined,
        link: savedLink ?? undefined,
      });
    }, 400);
    return () => clearTimeout(t);
  }, [persistKey, design, stickers, phase, retakeIndex, session.shots, isSecond, layout, savedLink]);

  /* ── duo: sync ── */
  const { setLocalStream } = duo ?? {};
  useEffect(() => {
    setLocalStream?.(camera.stream);
  }, [setLocalStream, camera.stream]);

  // Tell the friend whether to mirror my video (front camera = mirrored, like my own preview).
  useEffect(() => {
    if (connected) duoSend?.({ type: "mirror", mirror: camera.mirror });
  }, [connected, duoSend, camera.mirror]);

  // Host → guest: countdown and screen (shoot/edit) follow the host.
  useEffect(() => {
    if (isHost && connected) duoSend?.({ type: "countdown", value: session.countdown, index: session.activeIndex });
  }, [isHost, connected, duoSend, session.countdown, session.activeIndex]);
  useEffect(() => {
    if (isHost && connected) duoSend?.({ type: "phase", phase, retakeIndex });
  }, [isHost, connected, duoSend, phase, retakeIndex]);

  // Latest values for the message handler / join handshake (avoids stale closures).
  const latest = useRef({ design, phase, retakeIndex, shots: session.shots, onShutter, retakeFromEdit, runShoot });
  useEffect(() => {
    latest.current = { design, phase, retakeIndex, shots: session.shots, onShutter, retakeFromEdit, runShoot };
  });

  // Host: when the friend (re)joins, send the setup and any photos already taken.
  useEffect(() => {
    if (!isHost || !connected || !duoSend) return;
    const l = latest.current;
    duoSend({
      type: "hello",
      config: { frameId: config.frameId, count: config.count, themeId: config.themeId },
      filterId: l.design.filterId,
      intensity: l.design.intensity,
      phase: l.phase,
      retakeIndex: l.retakeIndex,
    });
    l.shots.forEach((shot, index) => {
      if (shot) encodeFrame(shot.canvas).then((data) => duoSend({ type: "shot", index, data })).catch(() => {});
    });
  }, [isHost, connected, duoSend, config]);

  const { put: putShot, flash: flashShot, mirrorCountdown, reset: resetShots, running } = session;
  const onDuoMessage = useCallback(
    (msg: DuoMessage) => {
      const l = latest.current;
      switch (msg.type) {
        case "filter":
          setDesign((d) => ({ ...d, filterId: msg.filterId, intensity: msg.intensity }));
          break;
        case "__connected":
          setToast(isHost ? "Your friend joined! Strike a pose." : "Connected! Say cheese.");
          break;
        case "__closed":
          setToast(isHost ? "Your friend left. They can rejoin with the same link." : "Connection lost — reconnecting…");
          break;
      }
      if (isGuest) {
        switch (msg.type) {
          case "countdown":
            mirrorCountdown(msg.value, msg.index);
            break;
          case "snap": {
            const mine = captureLocal();
            flashShot();
            if (mine)
              encodeFrame(mine, 1000)
                .then((data) => duoSend?.({ type: "frame", id: msg.id, data }))
                .catch(() => {});
            break;
          }
          case "shot":
            decodeFrame(msg.data).then((c) => putShot(msg.index, c)).catch(() => {});
            break;
          case "phase":
            setPhase(msg.phase);
            setRetakeIndex(msg.retakeIndex);
            break;
          case "reset":
            resetShots();
            break;
        }
      }
      if (isHost) {
        switch (msg.type) {
          case "shutter":
            l.onShutter();
            break;
          case "retake":
            if (l.phase === "edit") l.retakeFromEdit(msg.index);
            else if (!running) void l.runShoot([msg.index]);
            break;
        }
      }
    },
    [isHost, isGuest, captureLocal, duoSend, flashShot, mirrorCountdown, putShot, resetShots, running],
  );
  const subscribe = duo?.subscribe;
  useEffect(() => subscribe?.(onDuoMessage), [subscribe, onDuoMessage]);

  /* ── stickers ── */
  const addSticker = (stickerId: string) => {
    const s: PlacedSticker = {
      uid: uid(),
      stickerId,
      x: layout.width * (0.3 + Math.random() * 0.4),
      y: layout.height * (0.3 + Math.random() * 0.4),
      size: layout.width * (getSticker(stickerId)?.defaultSize ?? DEFAULT_STICKER_SIZE),
      rotation: Math.random() * 24 - 12,
    };
    setStickers((list) => [...list, s]);
    setSelectedSticker(s.uid);
  };
  const changeSticker = (id: string, patch: Partial<PlacedSticker>) =>
    setStickers((list) => list.map((s) => (s.uid === id ? { ...s, ...patch } : s)));
  const selectSticker = (id: string | null) => {
    setSelectedSticker(id);
    // bring the selected sticker to the front
    if (id)
      setStickers((list) =>
        list[list.length - 1]?.uid === id
          ? list
          : [...list.filter((s) => s.uid !== id), ...list.filter((s) => s.uid === id)],
      );
  };

  /* ── export ── */
  const ready =
    !processed.busy &&
    processed.canvases.length === totalShots &&
    processed.canvases.every(Boolean);

  const buildPng = useCallback(async () => {
    await Promise.all([ensureFonts(), preloadStickerImages(stickers), preloadBrandMarks()]);
    // Render on a fresh CPU-backed canvas; verify it isn't blank and retry once if it is.
    for (let attempt = 0; attempt < 2; attempt++) {
      const canvas = composeDesign(createCanvas(1, 1), design, layout, processed.canvases, {
        scale: EXPORT_SCALE,
        stickers,
        placeholders: false,
        date: sessionDate,
        cpu: true,
      });
      if (!looksBlank(canvas)) return canvasToBlob(canvas);
    }
    throw new Error("Export produced a blank image");
  }, [design, layout, processed.canvases, stickers, sessionDate]);

  /*
   * Phones: browsers can't write straight into Photos/Gallery, but the share
   * sheet can ("Save Image" on iPhone, "Save to gallery"/Photos on Android).
   * iOS only opens it right after a tap, so the PNG is rendered in the
   * background while the user edits and is ready the moment they tap Save.
   */
  useEffect(() => {
    if (!isPhone || phase !== "edit" || !ready) return;
    let cancelled = false;
    const t = setTimeout(() => {
      buildPng()
        .then((blob) => !cancelled && setPrepared({ blob, source: buildPng }))
        .catch(() => {});
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isPhone, phase, ready, buildPng]);

  /** Desktop: regular file download. */
  const onDownload = async () => {
    setExporting("download");
    try {
      downloadBlob(await buildPng(), exportFilename());
      setToast("Downloaded! Check your Downloads folder.");
    } catch {
      setToast("Couldn't export — please try again.");
    } finally {
      setExporting(null);
    }
  };

  /**
   * Phones — "Save to Photos".
   * Websites can't write into the Photos app directly (only native apps can), so:
   *  - Android: a plain download lands in Gallery / Google Photos → 1 tap.
   *  - iPhone: share sheet → "Save Image" → 2 taps (the shortest path iOS allows).
   *  - In-app browsers (Messenger, IG) can't share files → long-press preview.
   */
  const onSavePhone = async () => {
    const fresh = prepared && prepared.source === buildPng ? prepared.blob : null;

    if (!ios) {
      setExporting("download");
      try {
        downloadBlob(fresh ?? (await buildPng()), exportFilename());
        setToast("Saved! Find it in your Gallery (Downloads).");
      } catch {
        setToast("Couldn't save — please try again.");
      } finally {
        setExporting(null);
      }
      return;
    }

    if (!canShareFiles()) {
      setExporting("download");
      try {
        setSaveFallback(fresh ?? (await buildPng()));
      } catch {
        setToast("Couldn't save — please try again.");
      } finally {
        setExporting(null);
      }
      return;
    }

    // Ready PNG → open the share sheet immediately (iOS needs it right after the tap).
    if (fresh) {
      shareBlob(fresh, exportFilename()).catch(() => setToast("Couldn't open the share sheet — please try again."));
      return;
    }
    setExporting("download");
    try {
      const blob = await buildPng();
      setPrepared({ blob, source: buildPng });
      try {
        await shareBlob(blob, exportFilename());
      } catch {
        // Safari may refuse after the wait — the photo is ready now, so one more tap works.
        setToast("Your photo is ready — tap Save to Photos again.");
      }
    } catch {
      setToast("Couldn't save — please try again.");
    } finally {
      setExporting(null);
    }
  };

  /** "Share" (any device): share sheet → Messenger, IG, etc. */
  const onShare = async () => {
    const fresh = prepared && prepared.source === buildPng ? prepared.blob : null;
    if (fresh && canShareFiles()) {
      shareBlob(fresh, exportFilename()).catch(() => setToast("Couldn't open the share sheet — please try again."));
      return;
    }
    setExporting("share");
    try {
      const blob = fresh ?? (await buildPng());
      setPrepared({ blob, source: buildPng });
      if (!canShareFiles()) {
        if (isPhone) setSaveFallback(blob);
        else {
          downloadBlob(blob, exportFilename());
          setToast("Sharing isn't supported here, so we downloaded it instead.");
        }
        return;
      }
      try {
        await shareBlob(blob, exportFilename());
      } catch {
        setToast("Your photo is ready — tap Share again.");
      }
    } catch {
      setToast("Couldn't export — please try again.");
    } finally {
      setExporting(null);
    }
  };

  /* ── render ── */
  const mySource = {
    stream: camera.stream,
    mirror: camera.mirror,
    onElement: camera.attachVideo,
    tag: duo ? "You" : undefined,
    overlay: faceOn ? (
      <FaceOverlay effect={faceFx} getVideo={camera.getVideo} mirror={camera.mirror} cssFilter={look.css} />
    ) : undefined,
  };
  const friendSource = {
    stream: duo?.remoteStream ?? null,
    mirror: duo?.remoteMirror ?? true,
    onElement: attachRemote,
    tag: "Friend",
    placeholder: (
      <span className="flex flex-col items-center gap-1.5 px-3 text-center text-xs text-white/75">
        <UserRound size={22} />
        {connected ? "Connecting video…" : "Waiting for your friend"}
      </span>
    ),
  };
  // Take turns: person A on the left, person B on the right (same as the finished photo).
  const passMine = { ...mySource, tag: "You" };
  const passSources = isFirst
    ? [
        passMine,
        {
          stream: null,
          mirror: false,
          tag: "Friend",
          placeholder: (
            <span className="flex flex-col items-center gap-1.5 px-3 text-center text-xs text-white/75">
              <UserRound size={22} />
              Your friend adds their pose here later
            </span>
          ),
        },
      ]
    : isSecond
      ? [{ stream: null, mirror: false, image: partnerUrls[viewIndex], tag: "Friend" }, passMine]
      : null;
  // Same order on both phones: host on the left, guest on the right — exactly like the photo.
  const viewfinderSources =
    passSources ?? (!duo ? [mySource] : isHost ? [mySource, friendSource] : [friendSource, mySource]);

  const capturing = session.countdown !== null;
  const shutterLabel = duo && !connected
    ? isHost
      ? "Waiting for your friend…"
      : "Reconnecting…"
    : isGuest
      ? session.running
        ? "Get ready!"
        : allTaken && retakeIndex === null
          ? "Waiting for your friend…"
          : "Tap to snap together"
      : session.running
    ? instant
      ? "Snap!"
      : "Tap to stop"
    : instant && retakeIndex === null && !allTaken
      ? `Tap to snap · photo ${taken + 1} of ${totalShots}`
      : retakeIndex !== null
      ? `Retake photo ${retakeIndex + 1}`
      : allTaken
        ? "Continue to edit"
        : taken > 0
          ? `Take ${remaining.length} more`
          : `Take ${totalShots} photo${totalShots > 1 ? "s" : ""}`;

  return (
    <div
      className={`preview-max flex flex-col transition-colors duration-300 ${
        phase === "edit" ? "h-[100dvh] overflow-hidden" : "min-h-[100dvh]"
      }`}
      style={{ fontFamily: "'Outfit', sans-serif", backgroundColor: p.bg, color: p.text }}
    >
      {/* ───────── Header (fades out during the countdown so the shot is distraction-free) ───────── */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur transition-opacity duration-300"
        style={{
          backgroundColor: dark ? "rgba(17,17,17,0.9)" : "rgba(255,255,255,0.9)",
          borderColor: p.border,
          opacity: capturing ? 0 : 1,
          pointerEvents: capturing ? "none" : "auto",
        }}
      >
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => leave(onBack)}
            className="flex items-center gap-1.5 text-sm transition-colors hover:text-red-600"
            style={{ color: p.sub, fontWeight: 500 }}
            aria-label="Back to setup"
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">Back</span>
          </button>

          <button
            type="button"
            onClick={() => leave(onHome)}
            className="hidden transition-transform hover:-rotate-2 md:flex"
          >
            <Logo size={28} dark={dark} />
          </button>

          {/* Step indicator */}
          <div className="mx-auto flex items-center gap-2 md:mx-0 md:ml-6">
            <StepPill n={1} label="Shoot" active={phase === "shoot"} done={phase === "edit"} p={p} />
            <span className="h-px w-5" style={{ backgroundColor: p.border }} />
            <StepPill n={2} label={isFirst ? "Send" : "Edit"} active={phase === "edit"} done={false} p={p} />
          </div>

          <div className="ml-auto hidden items-center gap-2 lg:flex">
            {[frame.name, `${filter.name} filter`].map((tag) => (
              <span
                key={tag}
                className="rounded-full border px-2.5 py-1 text-xs"
                style={{ borderColor: p.border, color: p.text, fontWeight: 500 }}
              >
                {tag}
              </span>
            ))}
          </div>
          <span
            className="hidden text-xs tabular-nums sm:inline lg:ml-2"
            style={{ color: p.sub, fontWeight: 500 }}
          >
            {taken} / {totalShots} shots
          </span>
          <button
            type="button"
            onClick={onToggleDark}
            aria-label="Toggle dark mode"
            className="transition-colors"
            style={{ color: dark ? "#a1a1aa" : "#9ca3af" }}
          >
            {dark ? <Moon size={18} strokeWidth={1.5} /> : <Sun size={18} strokeWidth={1.5} />}
          </button>
        </div>
      </header>

      {phase === "shoot" ? (
        /* ───────── SHOOT ─────────
           Phone: camera → tray → filters → controls (shutter stays in thumb reach)
           Desktop: camera + controls on the left, settings panel on the right */
        <main
          className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 pb-8 pt-4 sm:px-6 md:grid md:grid-cols-[minmax(0,1fr)_340px] md:content-start md:gap-x-8 md:gap-y-5 md:pt-6 md:[grid-template-areas:'cam_side''ctrl_side']"
        >
          <section className="flex flex-col items-center gap-3 md:[grid-area:cam]">
            <Viewfinder
              sources={viewfinderSources}
              loading={!camera.stream}
              error={camera.error}
              look={look}
              slot={layout.slots[viewIndex]}
              countdown={session.countdown}
              label={`${retakeIndex !== null ? `Retaking photo ${retakeIndex + 1}` : `Photo ${viewIndex + 1} of ${totalShots}`}${connected ? " · Live duo" : ""}`}
              dateText={dateText}
              maxHeight="var(--shoot-max)"
              badge={duo?.net && <NetBadge net={duo.net} />}
            />
            {isHost && !connected && <DuoInvite duo={duo} palette={p} />}
            {isGuest && duo.status !== "connected" && (
              <div
                className="w-full max-w-md rounded-2xl border p-4 text-center text-sm"
                style={{ borderColor: p.border, backgroundColor: p.panel, color: p.text }}
              >
                {duo.error ??
                  (duo.status === "connecting"
                    ? "Your friend's connection dropped — reconnecting automatically…"
                    : "The live session ended. You can still edit and save the photos you took together.")}
              </div>
            )}
            {totalShots > 1 && (
              <ShotTray
                thumbs={trayThumbs}
                activeIndex={session.running || retakeIndex !== null ? viewIndex : null}
                disabled={session.running}
                cssFilter={look.css}
                onRetake={(i) => (isGuest ? duo.send({ type: "retake", index: i }) : void runShoot([i]))}
                p={p}
              />
            )}
          </section>

          <aside
            className="md:self-start md:rounded-2xl md:border md:bg-[var(--panel)] md:p-5 md:[grid-area:side]"
            style={{ borderColor: p.border, ["--panel" as string]: p.panel }}
          >
            <PanelTitle title="Face fun" subtitle="Props that follow your face" p={p} />
            <FacePicker selectedId={faceFxId} onSelect={chooseFace} loading={faceStatus === "loading"} palette={p} />
            <div className="mt-4 md:mt-6 md:border-t md:pt-5" style={{ borderColor: p.border }}>
              <PanelTitle title="Filters" subtitle="Applied live and baked into every photo" p={p} />
            </div>
            <FilterPicker
                selectedId={design.filterId}
                onSelect={(filterId) => changeFilter({ filterId })}
                intensity={design.intensity}
                onIntensity={(intensity) => changeFilter({ intensity })}
                thumbSrc={liveThumb}
                dateText={dateText}
                palette={p}
              />

            <div className="mt-6 hidden border-t pt-5 md:block" style={{ borderColor: p.border }}>
              <PanelTitle title="Your strip" subtitle={`${frame.name} · ${frame.description}`} p={p} />
              <ul className="space-y-2 text-xs" style={{ color: p.sub }}>
                <li>
                  • {instant ? "No timer — every tap takes a photo instantly" : `${timer}-second countdown before each shot`}
                </li>
                <li className="hidden lg:list-item">• Press Space to take a photo</li>
                <li>• Tap a photo in the tray to retake just that one</li>
                <li>• Add stickers, captions & a date stamp after shooting</li>
              </ul>
            </div>
          </aside>

          {/* Controls */}
          <section
            className="flex flex-col items-center gap-3 md:[grid-area:ctrl]"
            style={{ opacity: camera.error ? 0.5 : 1 }}
          >
            {/* Timer: Off = instant capture on every tap (the host's timer runs a duo session) */}
            {!isGuest && (
            <div
              className="flex items-center gap-1 rounded-full border p-1"
              style={{ borderColor: p.border, backgroundColor: p.panel }}
              role="radiogroup"
              aria-label="Countdown timer"
            >
              <Timer size={14} className="mx-1.5" style={{ color: p.sub }} />
              {TIMERS.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={timer === t}
                  aria-label={t === 0 ? "No timer, instant capture" : `${t} second timer`}
                  disabled={session.running}
                  onClick={() => setTimer(t)}
                  className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs transition-all disabled:opacity-50 sm:text-sm"
                  style={{
                    fontWeight: 600,
                    backgroundColor: timer === t ? (t === 0 ? "#7a1f2b" : p.text) : "transparent",
                    color: timer === t ? "#ffffff" : p.text,
                  }}
                >
                  {t === 0 ? (
                    <>
                      <Zap size={13} fill={timer === 0 ? "currentColor" : "none"} /> Off
                    </>
                  ) : (
                    `${t}s`
                  )}
                </button>
              ))}
            </div>
            )}

            <div className="grid w-full max-w-md grid-cols-[1fr_auto_1fr] items-center gap-3">
              {/* Progress */}
              <span
                className="justify-self-start rounded-full border px-3 py-2 text-xs tabular-nums"
                style={{ borderColor: p.border, backgroundColor: p.panel, color: p.text, fontWeight: 700 }}
                aria-label={`${taken} of ${totalShots} photos taken`}
              >
                {taken}/{totalShots}
              </span>

              {/* Shutter with progress ring */}
              <ShutterButton
                running={session.running && !instant}
                // Instant mode: dim the shutter while the last photo is still being saved, so a
                // quick double tap is clearly "wait" rather than silently ignored.
                disabled={(!camera.stream && !allTaken) || (!!duo && !connected) || (instant && session.running)}
                progress={totalShots > 1 ? taken / totalShots : 0}
                label={shutterLabel}
                onClick={onShutter}
                p={p}
              />

              {/* Flip camera */}
              <button
                type="button"
                disabled={session.running}
                onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
                className="flex h-11 w-11 items-center justify-center justify-self-end rounded-full border transition-transform active:rotate-180 disabled:opacity-50"
                style={{ borderColor: p.border, backgroundColor: p.panel, color: p.text }}
                aria-label="Switch camera"
              >
                <SwitchCamera size={18} />
              </button>
            </div>

            <span className="text-sm" style={{ color: p.sub, fontWeight: 600 }}>
              {shutterLabel}
            </span>

            {retakeIndex !== null && !session.running && !isGuest && (
              <button
                type="button"
                onClick={() => {
                  setRetakeIndex(null);
                  setPhase("edit");
                }}
                className="text-xs underline-offset-4 hover:underline"
                style={{ color: p.sub, fontWeight: 500 }}
              >
                Cancel retake
              </button>
            )}
          </section>
        </main>
      ) : isFirst && firstHalves ? (
        /* ───────── TAKE TURNS: person A sends the link ───────── */
        <PassSend
          key={firstHalves.key}
          halves={firstHalves.urls}
          halfAspects={firstHalves.aspects}
          onRetake={retakeFromEdit}
          onCreate={() => pass.create(firstHalves.canvases, { filterId: design.filterId, intensity: design.intensity })}
          initialLink={savedLink?.key === firstHalves.key ? savedLink.url : undefined}
          onLinkCreated={(url) => setSavedLink({ key: firstHalves.key, url })}
          palette={p}
        />
      ) : (
        /* ───────── EDIT ─────────
           Portrait (phones / tablets): preview on top + bottom sheet with tools.
           Landscape & desktop: preview left + tools panel right.
           Both fill exactly one screen, so the preview never scrolls away while editing. */
        <main className={`flex min-h-0 flex-1 ${wide ? "flex-row" : "flex-col"}`}>
          <section
            ref={previewRef}
            className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-3 sm:p-6"
          >
            {previewSize.height > 0 && (
              <StripEditor
                design={design}
                layout={layout}
                shots={processed.canvases}
                stickers={stickers}
                date={sessionDate}
                selectedUid={selectedSticker}
                onSelect={selectSticker}
                onStickerChange={changeSticker}
                onStickerRemove={(id) => setStickers((list) => list.filter((s) => s.uid !== id))}
                busy={processed.busy}
                maxHeight={`${Math.floor(previewSize.height)}px`}
              />
            )}
          </section>

          <EditPanel
            variant={wide ? "side" : "sheet"}
            className={
              wide
                ? "h-full w-[min(420px,46vw)] shrink-0 border-l"
                : "h-[min(48dvh,520px)] shrink-0 rounded-t-3xl border-t shadow-[0_-4px_16px_-8px_rgba(0,0,0,0.12)]"
            }
            design={design}
            onChange={updateDesign}
            onAddSticker={addSticker}
            onClearStickers={() => setStickers([])}
            stickerCount={stickers.length}
            thumbSrc={editThumb}
            dateText={dateText}
            onChangeLayout={() =>
              isGuest || isSecond || isDone
                ? setToast("The layout was picked by the person who started this strip.")
                : leave(onBack)
            }
            photos={trayThumbs}
            onRetake={retakeFromEdit}
            onStartOver={startOver}
            palette={p}
            footer={
              <>
              {canDeleteFromServer && (
                <p className="mb-2 flex items-center justify-center gap-1.5 text-xs" style={{ color: p.sub }}>
                  <Lock size={12} className="text-red-600 dark:text-red-400" />
                  Private &amp; secure ·
                  <button type="button" className="font-semibold underline underline-offset-2" onClick={removeFromServer}>
                    Delete now
                  </button>
                </p>
              )}
              {isSecond && passUpload !== "idle" && (
                <p className="mb-2 flex items-center justify-center gap-1.5 text-xs" style={{ color: p.sub, fontWeight: 600 }}>
                  {passUpload === "sending" && <LoaderCircle size={13} className="animate-spin" />}
                  {passUpload === "sent" && <Check size={13} className="text-emerald-600" />}
                  {passUpload === "sending"
                    ? "Encrypting & sending your photos to your friend…"
                    : passUpload === "sent"
                      ? "Sent — your friend can open the same link to get this strip"
                      : passUpload === "claimed"
                        ? "This strip was already finished on another phone, so your photos weren't sent."
                        : "Couldn't send to your friend."}
                  {passUpload === "error" && (
                    <button type="button" className="underline" onClick={() => setUploadTry((n) => n + 1)}>
                      Try again
                    </button>
                  )}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => (isPhone ? onSavePhone() : onDownload())}
                  disabled={!ready || exporting !== null}
                  className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-red-600 py-3 text-sm text-white shadow-md transition-all hover:bg-red-700 active:scale-95 disabled:opacity-50"
                  style={{ fontWeight: 700 }}
                >
                  {exporting === "download" ? <LoaderCircle size={17} className="animate-spin" /> : <Download size={17} />}
                  <span className="truncate">{isPhone ? (ios ? "Save to Photos" : "Save to Gallery") : "Download PNG"}</span>
                </button>
                <button
                  type="button"
                  onClick={onShare}
                  disabled={!ready || exporting !== null}
                  className="flex shrink-0 items-center justify-center gap-2 rounded-full border px-4 py-3 text-sm text-red-600 dark:text-red-400 transition-all hover:bg-red-50 active:scale-95 disabled:opacity-50 sm:px-5"
                  style={{ borderColor: "#7a1f2b", fontWeight: 700 }}
                  aria-label="Share"
                >
                  {exporting === "share" ? <LoaderCircle size={17} className="animate-spin" /> : <Share2 size={17} />}
                  <span className="hidden min-[360px]:inline">Share</span>
                </button>
              </div>
              </>
            }
          />
        </main>
      )}

      {/* Camera flash */}
      {session.flashKey > 0 && (
        <div key={session.flashKey} className="animate-flash pointer-events-none fixed inset-0 z-50 bg-white" />
      )}

      {/* Phone fallback: long-press to save */}
      {saveFallback && (
        <SavePreview blob={saveFallback} filename={exportFilename()} onClose={() => setSaveFallback(null)} />
      )}

      {/* Toast */}
      {toast && (
        <div className="animate-fade-up fixed inset-x-0 bottom-6 z-50 flex justify-center px-4" role="status">
          <div
            className="rounded-full px-5 py-3 text-sm shadow-md"
            style={{ backgroundColor: p.text, color: p.panel, fontWeight: 600 }}
          >
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── small pieces ───────────────────────── */

/** Duo connection quality: direct = phone-to-phone (fast), relayed = through a server (slower). */
function NetBadge({ net }: { net: NonNullable<DuoSession["net"]> }) {
  const slow = net.relayed || (net.rttMs ?? 0) > 250;
  return (
    <span
      className="flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur"
      title={
        net.relayed
          ? "Your devices couldn't connect directly, so video goes through a relay server (slower)."
          : "Your devices are connected directly."
      }
    >
      <span className={`h-2 w-2 rounded-full ${slow ? "bg-amber-400" : "bg-emerald-400"}`} />
      {net.relayed ? "Relayed" : "Direct"}
      {net.rttMs != null && <span className="opacity-75">{net.rttMs} ms</span>}
    </span>
  );
}

function StepPill({
  n,
  label,
  active,
  done,
  p,
}: {
  n: number;
  label: string;
  active: boolean;
  done: boolean;
  p: BoothPalette;
}) {
  return (
    <span className="flex items-center gap-1.5 text-xs" style={{ fontWeight: 600, color: active ? p.text : p.sub }}>
      <span
        className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] text-white transition-colors"
        style={{ backgroundColor: active || done ? "#7a1f2b" : p.sub, fontWeight: 700 }}
      >
        {done ? <Check size={12} strokeWidth={3} /> : n}
      </span>
      {label}
    </span>
  );
}

function PanelTitle({ title, subtitle, p }: { title: string; subtitle: string; p: BoothPalette }) {
  return (
    <div className="mb-4">
      <p className="text-sm" style={{ fontWeight: 700, color: p.text }}>
        {title}
      </p>
      <p className="text-xs" style={{ color: p.sub }}>
        {subtitle}
      </p>
    </div>
  );
}

function ShotTray({
  thumbs,
  activeIndex,
  disabled,
  cssFilter,
  onRetake,
  p,
}: {
  thumbs: (string | null)[];
  activeIndex: number | null;
  disabled: boolean;
  cssFilter: string;
  onRetake: (i: number) => void;
  p: BoothPalette;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {thumbs.map((src, i) => {
        const active = i === activeIndex;
        return (
          <button
            key={i}
            type="button"
            disabled={!src || disabled}
            onClick={() => onRetake(i)}
            className="group relative h-12 w-12 overflow-hidden rounded-xl border-2 transition-all disabled:cursor-default"
            style={{
              borderColor: active ? "#7a1f2b" : src ? "transparent" : p.border,
              borderStyle: src || active ? "solid" : "dashed",
              backgroundColor: p.panel,
              transform: active ? "translateY(-2px)" : undefined,
            }}
            aria-label={src ? `Retake photo ${i + 1}` : `Photo ${i + 1} not taken yet`}
          >
            {src ? (
              <>
                <img
                  src={src}
                  alt=""
                  className="animate-sticker-in h-full w-full object-cover"
                  style={{ filter: cssFilter === "none" ? undefined : cssFilter }}
                />
                {!disabled && (
                  <span className="absolute inset-0 flex items-center justify-center bg-red-600/70 text-white opacity-0 transition-opacity group-hover:opacity-100">
                    <RotateCcw size={16} />
                  </span>
                )}
              </>
            ) : (
              <span className="text-xs" style={{ color: active ? "#7a1f2b" : p.sub, fontWeight: 700 }}>
                {i + 1}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Big red shutter. The ring around it fills up as photos are taken. */
function ShutterButton({
  running,
  disabled,
  progress,
  label,
  onClick,
  p,
}: {
  running: boolean;
  disabled: boolean;
  progress: number;
  label: string;
  onClick: () => void;
  p: BoothPalette;
}): ReactNode {
  const R = 42;
  const C = 2 * Math.PI * R;
  return (
    <div className="relative h-[92px] w-[92px]">
      <svg viewBox="0 0 92 92" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="46" cy="46" r={R} fill="none" stroke={p.border} strokeWidth="4" />
        <circle
          cx="46"
          cy="46"
          r={R}
          fill="none"
          stroke="#7a1f2b"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - progress)}
          className="transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="absolute inset-[10px] flex items-center justify-center rounded-full bg-red-600 text-white shadow-lg transition-all hover:bg-red-700 active:scale-90 disabled:opacity-40"
        aria-label={label}
      >
        {running ? <Square size={22} fill="currentColor" /> : <Camera size={28} strokeWidth={2.2} />}
      </button>
    </div>
  );
}
