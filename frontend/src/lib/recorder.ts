import {
  StartVideoSession,
  AppendVideoChunk,
  FinishVideoSession,
  CancelVideoSession,
} from '../../wailsjs/go/main/App';
import { storage } from '../../wailsjs/go/models';

export type VideoFormat = 'mp4' | 'webm';
export type RecorderState = 'idle' | 'selecting' | 'recording' | 'paused' | 'saving';

/** Normalized crop rectangle (0..1 relative to source video dimensions). */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecorderOptions {
  format: VideoFormat;
  fps: 30 | 60;
  systemAudio: boolean;
  micAudio: boolean;
}

export interface RecorderCallbacks {
  onStreamReady?: (stream: MediaStream) => void;
  onStateChange?: (state: RecorderState) => void;
  onFinished?: (item: storage.MediaItem) => void;
  onError?: (message: string) => void;
}

export function pickSupportedMime(format: VideoFormat): { mimeType: string; actualFormat: VideoFormat } {
  const mp4Candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=h264,aac',
    'video/mp4',
  ];
  const webmCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm',
  ];

  if (format === 'mp4') {
    for (const mime of mp4Candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return { mimeType: mime, actualFormat: 'mp4' };
      }
    }
  }
  for (const mime of webmCandidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return { mimeType: mime, actualFormat: 'webm' };
    }
  }
  return { mimeType: '', actualFormat: 'webm' };
}

export function isFormatSupported(format: VideoFormat): boolean {
  const { actualFormat } = pickSupportedMime(format);
  return actualFormat === format;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Error leyendo datos de video'));
    reader.readAsDataURL(blob);
  });
}

function makeEven(n: number, min = 16): number {
  const clamped = Math.max(min, Math.round(n));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

export class ScreenRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private displayStream: MediaStream | null = null;
  private micStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private cropVideo: HTMLVideoElement | null = null;
  private cropCanvas: HTMLCanvasElement | null = null;
  private cropStream: MediaStream | null = null;
  private cropTimer: number | null = null;
  private sessionId: string | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private callbacks: RecorderCallbacks;
  private state: RecorderState = 'idle';

  constructor(callbacks: RecorderCallbacks) {
    this.callbacks = callbacks;
  }

  getState() {
    return this.state;
  }

  private setState(next: RecorderState) {
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  /** Step 1 for region mode: acquire display stream and wait for user to draw crop box. */
  async prepareSource(opts: { fps: 30 | 60; systemAudio: boolean }): Promise<MediaStream> {
    if (this.state !== 'idle') {
      throw new Error('Ya hay una grabacion o seleccion en curso');
    }

    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: opts.fps, max: opts.fps },
      },
      audio: opts.systemAudio,
    });
    this.displayStream = displayStream;

    const videoTrack = displayStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        if (this.state === 'selecting') {
          this.cancelPrepare();
        } else if (this.state === 'recording' || this.state === 'paused') {
          this.stop();
        }
      };
    }

    this.setState('selecting');
    return displayStream;
  }

  /** Cancel an active region selection without saving. */
  cancelPrepare() {
    if (this.state === 'selecting') {
      this.cleanupStreams();
      this.setState('idle');
    }
  }

  /** Direct full-source recording (no region selection step). */
  async start(opts: RecorderOptions): Promise<{ actualFormat: VideoFormat }> {
    await this.prepareSource({ fps: opts.fps, systemAudio: opts.systemAudio });
    return this.startPrepared(opts, null);
  }

  /** Step 2: start recording the prepared display stream, optionally cropped to a region. */
  async startPrepared(
    opts: RecorderOptions,
    crop: CropRect | null
  ): Promise<{ actualFormat: VideoFormat; width: number; height: number }> {
    if (this.state !== 'selecting' || !this.displayStream) {
      throw new Error('No hay una fuente seleccionada para grabar');
    }

    const displayStream = this.displayStream;
    let videoTracks: MediaStreamTrack[] = displayStream.getVideoTracks();
    let previewStream: MediaStream = displayStream;
    let outWidth = 0;
    let outHeight = 0;

    if (crop) {
      const hiddenVideo = document.createElement('video');
      hiddenVideo.srcObject = displayStream;
      hiddenVideo.muted = true;
      hiddenVideo.playsInline = true;
      await hiddenVideo.play();

      if (hiddenVideo.videoWidth === 0 || hiddenVideo.videoHeight === 0) {
        await new Promise<void>((resolve) => {
          hiddenVideo.onloadedmetadata = () => resolve();
          setTimeout(resolve, 500);
        });
      }

      const srcW = hiddenVideo.videoWidth || 1280;
      const srcH = hiddenVideo.videoHeight || 720;

      const sx = Math.max(0, Math.min(srcW - 16, Math.round(crop.x * srcW)));
      const sy = Math.max(0, Math.min(srcH - 16, Math.round(crop.y * srcH)));
      const sw = makeEven(Math.min(srcW - sx, crop.width * srcW));
      const sh = makeEven(Math.min(srcH - sy, crop.height * srcH));

      outWidth = sw;
      outHeight = sh;

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('No se pudo inicializar el lienzo de recorte');
      }

      this.cropVideo = hiddenVideo;
      this.cropCanvas = canvas;

      // Draw initial frame immediately so stream has valid pixels from t=0
      ctx.drawImage(hiddenVideo, sx, sy, sw, sh, 0, 0, sw, sh);

      const intervalMs = Math.max(15, Math.floor(1000 / opts.fps));
      this.cropTimer = window.setInterval(() => {
        if (this.state === 'recording' && hiddenVideo.readyState >= 2) {
          ctx.drawImage(hiddenVideo, sx, sy, sw, sh, 0, 0, sw, sh);
        }
      }, intervalMs);

      const cropStream = canvas.captureStream(opts.fps);
      this.cropStream = cropStream;
      videoTracks = cropStream.getVideoTracks();
      previewStream = cropStream;
    } else {
      const settings = videoTracks[0]?.getSettings();
      outWidth = settings?.width || 0;
      outHeight = settings?.height || 0;
    }

    // Mix system audio + optional microphone audio
    let audioTracks: MediaStreamTrack[] = [...displayStream.getAudioTracks()];

    if (opts.micAudio) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
          },
          video: false,
        });
        this.micStream = micStream;

        const allAudio = [...displayStream.getAudioTracks(), ...micStream.getAudioTracks()];
        if (allAudio.length > 1) {
          const ctx = new AudioContext();
          this.audioCtx = ctx;
          const dest = ctx.createMediaStreamDestination();
          if (displayStream.getAudioTracks().length > 0) {
            ctx
              .createMediaStreamSource(new MediaStream(displayStream.getAudioTracks()))
              .connect(dest);
          }
          if (micStream.getAudioTracks().length > 0) {
            ctx.createMediaStreamSource(micStream).connect(dest);
          }
          audioTracks = dest.stream.getAudioTracks();
        } else {
          audioTracks = allAudio;
        }
      } catch {
        // Proceed without mic if user denied microphone permission
      }
    }

    const combinedStream = new MediaStream([...videoTracks, ...audioTracks]);

    const { mimeType, actualFormat } = pickSupportedMime(opts.format);
    const session = await StartVideoSession(actualFormat);
    this.sessionId = session.sessionId;
    this.writeQueue = Promise.resolve();

    const recorderOpts: MediaRecorderOptions = {
      videoBitsPerSecond: opts.fps === 60 ? 8_000_000 : 5_000_000,
    };
    if (mimeType) {
      recorderOpts.mimeType = mimeType;
    }

    const recorder = new MediaRecorder(combinedStream, recorderOpts);
    this.mediaRecorder = recorder;

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (!ev.data || ev.data.size === 0 || !this.sessionId) return;
      const sid = this.sessionId;
      const chunk = ev.data;
      this.writeQueue = this.writeQueue.then(async () => {
        const b64 = await blobToBase64(chunk);
        await AppendVideoChunk(sid, b64);
      });
    };

    recorder.onstop = async () => {
      this.setState('saving');
      const sid = this.sessionId;
      this.sessionId = null;
      try {
        await this.writeQueue;
        if (sid) {
          const item = await FinishVideoSession(sid);
          this.callbacks.onFinished?.(item);
        }
      } catch (err) {
        if (sid) {
          await CancelVideoSession(sid).catch(() => {});
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.callbacks.onError?.(`Error al guardar el video: ${msg}`);
      } finally {
        this.cleanupStreams();
        this.setState('idle');
      }
    };

    recorder.onerror = () => {
      this.callbacks.onError?.('Ocurrio un error durante la grabacion');
      this.stop();
    };

    this.callbacks.onStreamReady?.(previewStream);
    recorder.start(1000);
    this.setState('recording');
    return { actualFormat, width: outWidth, height: outHeight };
  }

  pause() {
    if (this.mediaRecorder && this.state === 'recording') {
      this.mediaRecorder.pause();
      this.setState('paused');
    }
  }

  resume() {
    if (this.mediaRecorder && this.state === 'paused') {
      this.mediaRecorder.resume();
      this.setState('recording');
    }
  }

  stop() {
    if (this.mediaRecorder && (this.state === 'recording' || this.state === 'paused')) {
      try {
        this.mediaRecorder.stop();
      } catch {
        this.cleanupStreams();
        this.setState('idle');
      }
    }
  }

  private cleanupStreams() {
    if (this.cropTimer !== null) {
      window.clearInterval(this.cropTimer);
      this.cropTimer = null;
    }
    this.cropStream?.getTracks().forEach((t) => t.stop());
    this.cropStream = null;
    if (this.cropVideo) {
      this.cropVideo.pause();
      this.cropVideo.srcObject = null;
      this.cropVideo = null;
    }
    this.cropCanvas = null;
    this.displayStream?.getTracks().forEach((t) => t.stop());
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.audioCtx?.close().catch(() => {});
    this.displayStream = null;
    this.micStream = null;
    this.audioCtx = null;
    this.mediaRecorder = null;
  }
}
