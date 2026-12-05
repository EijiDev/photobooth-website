import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Peer, type DataConnection, type MediaConnection } from "peerjs";
import type { BoothConfig } from "../booth/types";
import {
  decodeFrame,
  inviteLink,
  makeRoomCode,
  PEER_PREFIX,
  type DuoMessage,
  type Phase,
} from "./protocol";

export type DuoRole = "host" | "guest";
export type DuoStatus =
  | "starting"
  | "waiting"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface DuoHello {
  config: BoothConfig;
  filterId: string;
  intensity: number;
  phase: Phase;
  retakeIndex: number | null;
}

/** Live connection quality, measured from WebRTC stats. */
export interface DuoNet {
  /** True when video goes through a relay server instead of phone-to-phone (slower). */
  relayed: boolean;
  /** Round-trip delay in ms (null until measured). */
  rttMs: number | null;
}

/**
 * The live preview doesn't need full camera resolution (photos are captured
 * locally at full quality). Sending ~540p at 24fps keeps the call smooth and
 * light on phones and slow networks.
 */
function tunePreviewVideo(pc: RTCPeerConnection | undefined) {
  pc?.getSenders().forEach((sender) => {
    const track = sender.track;
    if (!track || track.kind !== "video") return;
    const { width = 1280, height = 720 } = track.getSettings();
    const params = sender.getParameters();
    if (!params.encodings?.length) return;
    params.encodings[0].scaleResolutionDownBy = Math.max(1, Math.min(width, height) / 540);
    params.encodings[0].maxFramerate = 24;
    params.encodings[0].maxBitrate = 1_000_000;
    sender.setParameters(params).catch(() => {});
  });
}

/** Reads the active candidate pair: direct (host/srflx) vs relay, and the round-trip time. */
async function readNet(pc: RTCPeerConnection): Promise<DuoNet | null> {
  const stats = await pc.getStats();
  let pairId: string | undefined;
  stats.forEach((r) => {
    if (r.type === "transport" && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId;
  });
  let pair: RTCIceCandidatePairStats | undefined;
  stats.forEach((r) => {
    if (r.type !== "candidate-pair") return;
    if ((pairId && r.id === pairId) || (!pairId && r.nominated && r.state === "succeeded")) pair = r;
  });
  if (!pair) return null;
  const local = stats.get(pair.localCandidateId) as { candidateType?: string } | undefined;
  const remote = stats.get(pair.remoteCandidateId) as { candidateType?: string } | undefined;
  return {
    relayed: local?.candidateType === "relay" || remote?.candidateType === "relay",
    rttMs: pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
  };
}

export interface DuoSession {
  role: DuoRole;
  code: string;
  link: string;
  status: DuoStatus;
  error: string | null;
  /** The other person's live camera. */
  remoteStream: MediaStream | null;
  /** Whether to mirror the other person's video (they're on a front camera). */
  remoteMirror: boolean;
  /** Connection quality (direct vs relayed, delay). */
  net: DuoNet | null;
  /** Guest only: the host's setup, received on connect. */
  hello: DuoHello | null;
  send: (msg: DuoMessage) => boolean;
  /** Give the session your camera stream (and again whenever it changes). */
  setLocalStream: (stream: MediaStream | null) => void;
  /** Listen for messages. Messages that arrive before anyone listens are queued. */
  subscribe: (fn: (msg: DuoMessage) => void) => () => void;
  /** Host: wait for the guest's photo for a given snap id (null on timeout). */
  waitForFrame: (
    id: number,
    timeoutMs: number,
  ) => Promise<HTMLCanvasElement | null>;
}

/**
 * ICE servers for the connection:
 *  - STUN (free) lets devices find a direct path to each other.
 *  - TURN relay (Cloudflare, via our /api/turn function) carries the video when a
 *    direct path is blocked — e.g. home routers that isolate devices on the same Wi-Fi.
 * PeerJS's built-in free relays are no longer reachable, so they're not used.
 */
async function loadIceServers(): Promise<RTCIceServer[]> {
  const stun: RTCIceServer[] = [
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.l.google.com:19302" },
  ];
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch("/api/turn", { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(t);
    if (!res.ok) return stun;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    return [...stun, ...(data.iceServers ?? [])];
  } catch {
    return stun; // no relay configured (e.g. local dev): direct connections only
  }
}

/** Shown when the devices found no path at all (direct blocked + no relay). */
const BLOCKED_MESSAGE =
  "Your devices couldn't reach each other — this network blocks direct connections. Try mobile data on one device, or a different Wi-Fi.";

function friendlyError(type: string | undefined, role: DuoRole): string {
  switch (type) {
    case "peer-unavailable":
      return role === "guest"
        ? "This invite isn't active anymore. Ask your friend to open the booth and send a new link."
        : "Couldn't reach your friend. Ask them to open the link again.";
    case "browser-incompatible":
      return "This browser can't do live duo. Please open the link in Chrome or Safari.";
    case "unavailable-id":
      return "That room is busy. Please go back and start the duo booth again.";
    default:
      return "Can't connect right now. Check your internet connection and try again.";
  }
}

/**
 * One live duo connection (PeerJS = free public matchmaker + WebRTC).
 * Host: creates a room and waits. Guest: joins the room from the invite link.
 */
export function useDuoSession(role: DuoRole, joinCode?: string): DuoSession {
  const [code] = useState(() => joinCode ?? makeRoomCode());
  const [status, setStatus] = useState<DuoStatus>("starting");
  const [error, setError] = useState<string | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteMirror, setRemoteMirror] = useState(true);
  const [hello, setHello] = useState<DuoHello | null>(null);
  const [net, setNet] = useState<DuoNet | null>(null);

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const callRef = useRef<MediaConnection | null>(null);
  /** Guest: try to get back to the host after the connection drops (e.g. host refreshed). */
  const reconnect = useRef<() => void>(() => {});
  const reconnectTries = useRef(0);
  const pendingAnswer = useRef<MediaConnection | null>(null);
  const localStream = useRef<MediaStream | null>(null);
  const listeners = useRef(new Set<(msg: DuoMessage) => void>());
  const queue = useRef<DuoMessage[]>([]);
  const frames = useRef(new Map<number, HTMLCanvasElement>());
  const waiters = useRef(
    new Map<number, (c: HTMLCanvasElement | null) => void>(),
  );

  const hostId = PEER_PREFIX + code;

  const emit = useCallback((msg: DuoMessage) => {
    if (listeners.current.size === 0) queue.current.push(msg);
    else listeners.current.forEach((fn) => fn(msg));
  }, []);

  const send = useCallback((msg: DuoMessage) => {
    const c = connRef.current;
    if (!c?.open) return false;
    try {
      c.send(msg);
      return true;
    } catch {
      return false;
    }
  }, []);

  const subscribe = useCallback((fn: (msg: DuoMessage) => void) => {
    listeners.current.add(fn);
    const pending = queue.current.splice(0);
    pending.forEach((m) => fn(m));
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const waitForFrame = useCallback((id: number, timeoutMs: number) => {
    const ready = frames.current.get(id);
    if (ready) {
      frames.current.delete(id);
      return Promise.resolve(ready);
    }
    return new Promise<HTMLCanvasElement | null>((resolve) => {
      const t = setTimeout(() => {
        waiters.current.delete(id);
        resolve(null);
      }, timeoutMs);
      waiters.current.set(id, (c) => {
        clearTimeout(t);
        resolve(c);
      });
    });
  }, []);

  /* ── media call ── */
  const attachCall = useCallback((call: MediaConnection) => {
    callRef.current = call;
    call.on("stream", (s) => {
      setRemoteStream(s);
      tunePreviewVideo(call.peerConnection);
    });
    call.on("close", () => {
      if (callRef.current === call) callRef.current = null;
      setRemoteStream(null);
    });
    call.on("error", () => {});
  }, []);

  /** Guest calls the host once both the data channel and the camera are ready. */
  const maybeCall = useCallback(() => {
    const peer = peerRef.current;
    if (
      role !== "guest" ||
      !peer ||
      callRef.current ||
      !connRef.current?.open ||
      !localStream.current
    )
      return;
    attachCall(peer.call(hostId, localStream.current));
  }, [role, hostId, attachCall]);

  const setLocalStream = useCallback(
    (stream: MediaStream | null) => {
      localStream.current = stream;
      if (!stream) return;
      // Host: answer a call that arrived before the camera was ready.
      if (pendingAnswer.current) {
        pendingAnswer.current.answer(stream);
        pendingAnswer.current = null;
      }
      // Camera switched (front/back): swap the track without reconnecting.
      const pc = callRef.current?.peerConnection;
      const track = stream.getVideoTracks()[0];
      if (pc && track) {
        const sender = pc
          .getSenders()
          .find((s) => s.track?.kind === "video" || s.track === null);
        sender?.replaceTrack(track).then(() => tunePreviewVideo(pc)).catch(() => {});
      }
      maybeCall();
    },
    [maybeCall],
  );

  /* ── data channel ── */
  const attachConn = useCallback(
    (conn: DataConnection) => {
      connRef.current = conn;
      // Connection attempt definitely failed (no direct path, no working relay) → say so
      // instead of loading forever.
      const pc = conn.peerConnection;
      pc?.addEventListener("iceconnectionstatechange", () => {
        if (pc.iceConnectionState === "failed" && connRef.current === conn && !conn.open) {
          setError(BLOCKED_MESSAGE);
          setStatus(role === "host" ? "waiting" : "error");
        }
      });
      conn.on("open", () => {
        reconnectTries.current = 0;
        setStatus("connected");
        setError(null);
        emit({ type: "__connected" });
        maybeCall();
      });
      conn.on("data", (raw) => {
        const msg = raw as DuoMessage;
        if (!msg || typeof msg !== "object" || !("type" in msg)) return;
        if (msg.type === "frame") {
          decodeFrame(msg.data)
            .then((c) => {
              const w = waiters.current.get(msg.id);
              if (w) {
                waiters.current.delete(msg.id);
                w(c);
              } else frames.current.set(msg.id, c);
            })
            .catch(() => {});
          return;
        }
        if (msg.type === "mirror") setRemoteMirror(msg.mirror);
        if (msg.type === "hello") {
          setHello({
            config: msg.config,
            filterId: msg.filterId,
            intensity: msg.intensity,
            phase: msg.phase,
            retakeIndex: msg.retakeIndex,
          });
        }
        emit(msg);
      });
      conn.on("close", () => {
        if (connRef.current !== conn) return;
        connRef.current = null;
        callRef.current?.close();
        callRef.current = null;
        setRemoteStream(null);
        setStatus(role === "host" ? "waiting" : "connecting");
        emit({ type: "__closed" });
        if (role === "guest") reconnect.current();
      });
      conn.on("error", () => {});
    },
    [emit, maybeCall, role],
  );

  /* ── connection quality (every 2s while the video call is up) ── */
  useEffect(() => {
    if (!remoteStream) return;
    const tick = () => {
      const pc = callRef.current?.peerConnection;
      if (!pc) return;
      readNet(pc)
        .then((n) => n && setNet((prev) => (prev && prev.relayed === n.relayed && prev.rttMs === n.rttMs ? prev : n)))
        .catch(() => {});
    };
    const first = setTimeout(tick, 800);
    const every = setInterval(tick, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [remoteStream]);

  /* ── peer lifecycle ── */
  useEffect(() => {
    let destroyed = false;
    let peer: Peer | null = null;
    // Start on the next tick: React's dev double-mount cancels this before a
    // duplicate room is registered on the matchmaker.
    let ice: RTCIceServer[] = [];
    let attempt = 0;
    const createPeer = () => {
      if (destroyed) return;
      const options = { debug: 0 as const, config: { iceServers: ice } };
      peer = role === "host" ? new Peer(hostId, options) : new Peer(options);
      setup(peer);
    };
    const start = setTimeout(() => {
      if (destroyed) return;
      loadIceServers().then((iceServers) => {
        ice = iceServers;
        createPeer();
      });
    }, 30);

    const setup = (peer: Peer) => {
      peerRef.current = peer;

      if (role === "guest") {
        // Every 3s for up to 2 minutes: the host may be refreshing their page.
        reconnect.current = () => {
          if (destroyed || peer.destroyed || connRef.current?.open) return;
          if (reconnectTries.current >= 40) {
            setStatus("disconnected");
            return;
          }
          reconnectTries.current++;
          setTimeout(() => {
            if (destroyed || peer.destroyed || connRef.current?.open) return;
            const attempt = peer.connect(hostId, { reliable: true, serialization: "binary" });
            attachConn(attempt);
            setTimeout(() => {
              if (!attempt.open && connRef.current === attempt) {
                connRef.current = null;
                attempt.close();
                reconnect.current();
              }
            }, 8000);
          }, 3000);
        };
      }

      peer.on("open", () => {
        if (role === "host")
          setStatus((s) => (s === "connected" ? s : "waiting"));
        else {
          setStatus("connecting");
          attachConn(
            peer.connect(hostId, { reliable: true, serialization: "binary" }),
          );
        }
      });

      if (role === "host") {
        peer.on("connection", (conn) => {
          // One guest at a time; a returning guest replaces a dead connection.
          if (connRef.current?.open) {
            conn.on("open", () => conn.close());
            return;
          }
          attachConn(conn);
        });
        peer.on("call", (call) => {
          callRef.current?.close();
          attachCall(call);
          if (localStream.current) call.answer(localStream.current);
          else pendingAnswer.current = call;
        });
      }

      peer.on("disconnected", () => {
        // Lost the matchmaker (not the friend): reconnect so the link keeps working.
        if (!destroyed && !peer.destroyed) peer.reconnect();
      });
      peer.on("error", (err) => {
        const type = (err as { type?: string }).type;
        // Guest reconnecting while the host is still coming back: keep trying quietly.
        if (role === "guest" && type === "peer-unavailable" && reconnectTries.current > 0) {
          connRef.current = null;
          reconnect.current();
          return;
        }
        // After a refresh the host re-uses its room code; the matchmaker may still hold
        // the old page's registration for a few seconds — retry instead of failing.
        if (role === "host" && type === "unavailable-id" && attempt < 8) {
          attempt++;
          peer.destroy();
          setTimeout(createPeer, 1500);
          return;
        }
        if (
          type === "network" ||
          type === "server-error" ||
          type === "socket-error"
        ) {
          if (connRef.current?.open) return; // the friend is still connected directly
        }
        setError(friendlyError(type, role));
        setStatus("error");
      });
    };

    return () => {
      destroyed = true;
      clearTimeout(start);
      peer?.destroy();
      peerRef.current = null;
      connRef.current = null;
      callRef.current = null;
    };
  }, [role, hostId, attachConn, attachCall]);

  return useMemo(
    () => ({
      role,
      code,
      link: inviteLink(code),
      status,
      error,
      remoteStream,
      remoteMirror,
      net: remoteStream ? net : null,
      hello,
      send,
      setLocalStream,
      subscribe,
      waitForFrame,
    }),
    [
      role,
      code,
      status,
      error,
      remoteStream,
      remoteMirror,
      net,
      hello,
      send,
      setLocalStream,
      subscribe,
      waitForFrame,
    ],
  );
}
