import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Video,
  History,
  RefreshCw,
  FolderOpen,
  Copy,
  Check,
  Play,
  Pause,
  Square,
  Monitor,
  AppWindow,
  Crop,
  Globe,
  Trash2,
  ExternalLink,
  Pencil,
  Volume2,
  Mic,
  Minimize2,
  Maximize2,
  Search,
  Sparkles,
  Settings2,
  ChevronDown,
  X,
} from 'lucide-react';
import {
  GetConfig,
  UpdateConfig,
  SelectOutputDir,
  ListWindows,
  GetScreenInfo,
  CaptureScreenshot,
  CopyFileToClipboard,
  ListHistory,
  RenameMedia,
  DeleteMedia,
  OpenOutputFolder,
  RevealInExplorer,
  OpenMediaFile,
  SetCompactMode,
} from '../wailsjs/go/main/App';
import { EventsOn } from '../wailsjs/runtime/runtime';
import { capture, main as mainModels, storage } from '../wailsjs/go/models';
import {
  ScreenRecorder,
  VideoFormat,
  VideoQuality,
  RecorderState,
  CropRect,
  isFormatSupported,
} from './lib/recorder';
import { RegionSelector } from './components/RegionSelector';
import { ImageRegionSelector, PixelRegion } from './components/ImageRegionSelector';

type Tab = 'screenshot' | 'record' | 'history';
type ImageFormat = 'png' | 'jpg' | 'webp' | 'bmp';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0');
  const s = (totalSeconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('screenshot');
  const [compactMode, setCompactMode] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Config & system state
  const [config, setConfig] = useState<storage.Config | null>(null);
  const [windowsList, setWindowsList] = useState<capture.WindowInfo[]>([]);
  const [windowSearch, setWindowSearch] = useState('');
  const [loadingWindows, setLoadingWindows] = useState(false);

  // Minimalist screenshot state
  const [shotMenuOpen, setShotMenuOpen] = useState(false);
  const [shotOptionsOpen, setShotOptionsOpen] = useState(false);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [regionSnapshot, setRegionSnapshot] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  const [imgFormat, setImgFormat] = useState<ImageFormat>('png');
  const [jpgQuality, setJpgQuality] = useState(92);
  const [copyToClipboard, setCopyToClipboard] = useState(true);
  const [hideOnCapture, setHideOnCapture] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [lastShot, setLastShot] = useState<mainModels.ScreenshotResult | null>(null);

  // Video recording state
  const [recordArea, setRecordArea] = useState<'full' | 'region'>('full');
  const [selectingStream, setSelectingStream] = useState<MediaStream | null>(null);
  const [videoFormat, setVideoFormat] = useState<VideoFormat>('mp4');
  const [videoQuality, setVideoQuality] = useState<VideoQuality>('high');
  const [fps, setFps] = useState<30 | 60>(30);
  const [systemAudio, setSystemAudio] = useState(true);
  const [micAudio, setMicAudio] = useState(false);
  const [autoCompact, setAutoCompact] = useState(true);
  const [recState, setRecState] = useState<RecorderState>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const recorderRef = useRef<ScreenRecorder | null>(null);
  const mp4Supported = useMemo(() => isFormatSupported('mp4'), []);

  // History state
  const [history, setHistory] = useState<storage.MediaItem[]>([]);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'image' | 'video'>('all');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const showToast = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ text, kind });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshWindows = async () => {
    setLoadingWindows(true);
    try {
      const list = await ListWindows();
      setWindowsList(list || []);
    } catch (err) {
      showToast(`No se pudieron listar ventanas: ${String(err)}`, 'err');
    } finally {
      setLoadingWindows(false);
    }
  };

  const refreshHistory = async () => {
    try {
      const items = await ListHistory();
      setHistory(items || []);
    } catch {
      // ignore initial read errors
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const [cfg] = await Promise.all([GetConfig(), GetScreenInfo()]);
        setConfig(cfg);
        setImgFormat((cfg.defaultFormat as ImageFormat) || 'png');
        setVideoFormat(mp4Supported ? 'mp4' : ((cfg.defaultVideoFormat as VideoFormat) || 'webm'));
        setFps(cfg.defaultFps === 60 ? 60 : 30);
        setCopyToClipboard(cfg.copyToClipboard);
      } catch {
        // fallback defaults
      }
      await Promise.all([refreshWindows(), refreshHistory()]);
    })();
  }, [mp4Supported]);

  // Recording timer
  useEffect(() => {
    if (recState !== 'recording') return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recState]);

  // Setup recorder instance
  useEffect(() => {
    recorderRef.current = new ScreenRecorder({
      onStreamReady: (stream) => {
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          previewVideoRef.current.play().catch(() => {});
        }
      },
      onStateChange: (next) => {
        setRecState(next);
        if (next === 'idle') {
          setSelectingStream(null);
          if (previewVideoRef.current) {
            previewVideoRef.current.srcObject = null;
          }
          setCompactMode(false);
          SetCompactMode(false).catch(() => {});
        }
      },
      onFinished: (item) => {
        showToast(`Grabacion guardada: ${item.name}`);
        refreshHistory();
      },
      onError: (msg) => {
        showToast(msg, 'err');
      },
    });
  }, []);

  // Global Windows hotkeys from Go backend
  const captureRef = useRef<() => void>(() => {});
  const toggleRecordRef = useRef<() => void>(() => {});

  useEffect(() => {
    const hasWailsRuntime =
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { runtime?: { EventsOnMultiple?: unknown } }).runtime?.EventsOnMultiple);
    if (!hasWailsRuntime) return;

    const offShot = EventsOn('hotkey:screenshot', () => {
      captureRef.current();
    });
    const offRec = EventsOn('hotkey:record', () => {
      toggleRecordRef.current();
    });
    return () => {
      offShot();
      offRec();
    };
  }, []);

  const runScreenshot = async (opts: {
    mode: 'window' | 'fullscreen' | 'region';
    windowId?: number;
    region?: PixelRegion;
  }) => {
    if (capturing) return;
    setShotMenuOpen(false);
    setShotOptionsOpen(false);
    setWindowPickerOpen(false);
    setCapturing(true);
    try {
      const req = new mainModels.ScreenshotRequest({
        mode: opts.mode,
        windowId: opts.windowId || 0,
        x: opts.region?.x || 0,
        y: opts.region?.y || 0,
        width: opts.region?.width || 0,
        height: opts.region?.height || 0,
        format: imgFormat,
        quality: jpgQuality,
        copyToClipboard,
        hideApp: hideOnCapture,
      });
      const result = await CaptureScreenshot(req);
      setLastShot(result);
      showToast(
        result.copied
          ? `Guardado (${result.item.format}) y copiado al portapapeles`
          : `Guardado: ${result.item.name}`
      );
      refreshHistory();
    } catch (err) {
      showToast(`Error al capturar: ${String(err)}`, 'err');
    } finally {
      setCapturing(false);
    }
  };

  const handleStartRegionScreenshot = async () => {
    if (capturing) return;
    setShotMenuOpen(false);
    setShotOptionsOpen(false);
    setWindowPickerOpen(false);
    setCapturing(true);
    try {
      const tempReq = new mainModels.ScreenshotRequest({
        mode: 'fullscreen',
        windowId: 0,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        format: 'jpg',
        quality: 85,
        copyToClipboard: false,
        hideApp: true,
      });
      const snap = await CaptureScreenshot(tempReq);
      // Remove temporary preview file immediately; we only keep the final cropped screenshot
      DeleteMedia(snap.item.path).catch(() => {});
      setRegionSnapshot({
        url: snap.previewUrl,
        width: snap.width,
        height: snap.height,
      });
    } catch (err) {
      showToast(`No se pudo preparar la seleccion: ${String(err)}`, 'err');
    } finally {
      setCapturing(false);
    }
  };

  const handleConfirmShotRegion = async (rect: PixelRegion) => {
    setRegionSnapshot(null);
    await runScreenshot({ mode: 'region', region: rect });
  };

  const handleOpenWindowPicker = async () => {
    setShotMenuOpen(false);
    setShotOptionsOpen(false);
    setWindowPickerOpen(true);
    await refreshWindows();
  };

  captureRef.current = () => {
    setActiveTab('screenshot');
    handleStartRegionScreenshot();
  };

  const handleStartRecording = async () => {
    if (!recorderRef.current) return;
    try {
      setElapsedSec(0);
      if (recordArea === 'region') {
        const stream = await recorderRef.current.prepareSource({ fps, systemAudio });
        setSelectingStream(stream);
        showToast('Dibuja la region a grabar sobre la vista previa');
        return;
      }
      const { actualFormat } = await recorderRef.current.start({
        format: videoFormat,
        quality: videoQuality,
        fps,
        systemAudio,
        micAudio,
      });
      if (actualFormat !== videoFormat) {
        showToast(`Tu sistema uso ${actualFormat.toUpperCase()} para compatibilidad`);
      } else {
        showToast(`Grabando en ${actualFormat.toUpperCase()} a ${fps} FPS`);
      }
      if (autoCompact) {
        setCompactMode(true);
        await SetCompactMode(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancel') && !msg.toLowerCase().includes('denied')) {
        showToast(`No se pudo iniciar la grabacion: ${msg}`, 'err');
      }
    }
  };

  const handleConfirmRegion = async (crop: CropRect) => {
    if (!recorderRef.current) return;
    try {
      setSelectingStream(null);
      setElapsedSec(0);
      const { actualFormat, width, height } = await recorderRef.current.startPrepared(
        {
          format: videoFormat,
          quality: videoQuality,
          fps,
          systemAudio,
          micAudio,
        },
        crop
      );
      showToast(`Grabando region ${width}x${height} en ${actualFormat.toUpperCase()} a ${fps} FPS`);
      if (autoCompact) {
        setCompactMode(true);
        await SetCompactMode(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Error al grabar region: ${msg}`, 'err');
    }
  };

  const handleCancelRegion = () => {
    setSelectingStream(null);
    recorderRef.current?.cancelPrepare();
  };

  const handleStopRecording = () => {
    recorderRef.current?.stop();
  };

  const handleTogglePause = () => {
    if (recState === 'recording') {
      recorderRef.current?.pause();
    } else if (recState === 'paused') {
      recorderRef.current?.resume();
    }
  };

  toggleRecordRef.current = () => {
    if (recState === 'idle') {
      setActiveTab('record');
      handleStartRecording();
    } else if (recState === 'recording' || recState === 'paused') {
      handleStopRecording();
    }
  };

  const toggleCompact = async () => {
    const next = !compactMode;
    setCompactMode(next);
    await SetCompactMode(next);
  };

  const handleChangeFolder = async () => {
    try {
      const dir = await SelectOutputDir();
      if (dir && config) {
        setConfig({ ...config, outputDir: dir });
        showToast('Carpeta de destino actualizada');
        refreshHistory();
      }
    } catch (err) {
      showToast(`Error al elegir carpeta: ${String(err)}`, 'err');
    }
  };

  const persistFormat = async (fmt: ImageFormat) => {
    setImgFormat(fmt);
    if (config) {
      const updated = await UpdateConfig({ ...config, defaultFormat: fmt });
      setConfig(updated);
    }
  };

  const persistClipboardPref = async (val: boolean) => {
    setCopyToClipboard(val);
    if (config) {
      const updated = await UpdateConfig({ ...config, copyToClipboard: val });
      setConfig(updated);
    }
  };

  const handleCopyFile = async (path: string) => {
    try {
      await CopyFileToClipboard(path);
      setCopiedPath(path);
      showToast('Imagen copiada al portapapeles');
      setTimeout(() => setCopiedPath(null), 2000);
    } catch (err) {
      showToast(`Error al copiar: ${String(err)}`, 'err');
    }
  };

  const handleRenameSubmit = async (oldPath: string) => {
    if (!renameValue.trim()) {
      setRenamingPath(null);
      return;
    }
    try {
      await RenameMedia(oldPath, renameValue.trim());
      setRenamingPath(null);
      showToast('Archivo renombrado');
      refreshHistory();
    } catch (err) {
      showToast(`Error al renombrar: ${String(err)}`, 'err');
    }
  };

  const handleDelete = async (path: string) => {
    try {
      await DeleteMedia(path);
      showToast('Archivo eliminado');
      refreshHistory();
    } catch (err) {
      showToast(`Error al eliminar: ${String(err)}`, 'err');
    }
  };

  const filteredWindows = useMemo(() => {
    const q = windowSearch.trim().toLowerCase();
    if (!q) return windowsList;
    return windowsList.filter(
      (w) => w.title.toLowerCase().includes(q) || w.processName.toLowerCase().includes(q)
    );
  }, [windowsList, windowSearch]);

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return history;
    return history.filter((item) => item.kind === historyFilter);
  }, [history, historyFilter]);

  // Compact Floating Recording Bar
  if (compactMode) {
    return (
      <div className="h-screen w-screen bg-slate-950 border border-slate-800 flex items-center justify-between px-4 gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className={`w-3 h-3 rounded-full ${
              recState === 'recording'
                ? 'bg-rose-500 animate-pulse'
                : recState === 'paused'
                  ? 'bg-amber-400'
                  : 'bg-emerald-400'
            }`}
          />
          <span className="font-mono text-base font-semibold text-white tracking-wider">
            {formatDuration(elapsedSec)}
          </span>
          <span className="text-xs uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
            {recState === 'paused' ? 'Pausa' : recState === 'saving' ? 'Guardando' : 'REC'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {(recState === 'recording' || recState === 'paused') && (
            <>
              <button
                onClick={handleTogglePause}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 transition cursor-pointer"
                title={recState === 'recording' ? 'Pausar' : 'Reanudar'}
              >
                {recState === 'recording' ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <button
                onClick={handleStopRecording}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title="Detener y guardar"
              >
                <Square size={14} fill="currentColor" />
                Detener
              </button>
            </>
          )}
          <button
            onClick={toggleCompact}
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition cursor-pointer"
            title="Expandir ventana"
          >
            <Maximize2 size={15} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#090d16] text-slate-100">
      {/* Top Header */}
      <header className="h-14 border-b border-slate-800/80 px-5 flex items-center justify-between bg-slate-950/70 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Sparkles size={17} className="text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white leading-none">SnapTab</h1>
            <p className="text-[11px] text-slate-400 mt-0.5">Capturas &amp; Grabacion para Windows</p>
          </div>
        </div>

        {/* Mode Switcher */}
        <nav className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
          <button
            onClick={() => setActiveTab('screenshot')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'screenshot'
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Camera size={15} />
            Screenshot
          </button>
          <button
            onClick={() => setActiveTab('record')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'record'
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Video size={15} />
            Grabar
            {recState !== 'idle' && (
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            )}
          </button>
          <button
            onClick={() => {
              setActiveTab('history');
              refreshHistory();
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'history'
                ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <History size={15} />
            Historial
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-800 text-slate-300">
              {history.length}
            </span>
          </button>
        </nav>

        <div className="flex items-center gap-2">
          {recState !== 'idle' && (
            <button
              onClick={toggleCompact}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 transition cursor-pointer"
              title="Modo barra flotante"
            >
              <Minimize2 size={14} />
              Flotante
            </button>
          )}
          <button
            onClick={() => OpenOutputFolder()}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 flex items-center gap-1.5 transition cursor-pointer"
            title={config?.outputDir || 'Abrir carpeta de destino'}
          >
            <FolderOpen size={14} className="text-cyan-400" />
            Carpeta
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden flex flex-col">
        {/* TAB 1: SCREENSHOT (Minimalist) */}
        {activeTab === 'screenshot' && (
          <div className="flex-1 flex flex-col p-6 gap-4 overflow-hidden relative">
            {/* Minimalist Floating Action Bar */}
            {!regionSnapshot && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 relative">
                  {/* Primary Capture Button with Mode Popover */}
                  <button
                    onClick={() => {
                      setShotOptionsOpen(false);
                      setShotMenuOpen((v) => !v);
                    }}
                    disabled={capturing}
                    className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center gap-2 shadow-lg shadow-cyan-500/15 transition cursor-pointer"
                  >
                    <Camera size={15} />
                    {capturing ? 'Capturando...' : 'Capturar'}
                    <ChevronDown size={14} className={shotMenuOpen ? 'rotate-180 transition' : 'transition'} />
                  </button>

                  {shotMenuOpen && (
                    <div className="absolute left-0 top-11 z-30 w-60 rounded-2xl bg-slate-900/95 border border-slate-800 shadow-2xl p-1.5 backdrop-blur-md">
                      <button
                        onClick={handleStartRegionScreenshot}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-800/90 text-left flex items-center gap-3 transition cursor-pointer"
                      >
                        <Crop size={15} className="text-cyan-400 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold text-white">Elegir region</div>
                          <div className="text-[11px] text-slate-400">Arrastra el area exacta</div>
                        </div>
                      </button>
                      <button
                        onClick={handleOpenWindowPicker}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-800/90 text-left flex items-center gap-3 transition cursor-pointer"
                      >
                        <AppWindow size={15} className="text-cyan-400 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold text-white">Ventana o pestana</div>
                          <div className="text-[11px] text-slate-400">Elegir entre apps abiertas</div>
                        </div>
                      </button>
                      <button
                        onClick={() => runScreenshot({ mode: 'fullscreen' })}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-800/90 text-left flex items-center gap-3 transition cursor-pointer"
                      >
                        <Monitor size={15} className="text-cyan-400 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold text-white">Pantalla completa</div>
                          <div className="text-[11px] text-slate-400">Captura inmediata</div>
                        </div>
                      </button>
                    </div>
                  )}

                  {/* Compact Format Segmented Control */}
                  <div className="flex items-center bg-slate-900/90 border border-slate-800 rounded-xl p-0.5">
                    {(['png', 'jpg', 'webp', 'bmp'] as ImageFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        onClick={() => persistFormat(fmt)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold uppercase transition cursor-pointer ${
                          imgFormat === fmt
                            ? 'bg-slate-800 text-cyan-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>

                  {/* Minimal Options Popover Trigger */}
                  <div className="relative">
                    <button
                      onClick={() => {
                        setShotMenuOpen(false);
                        setShotOptionsOpen((v) => !v);
                      }}
                      className={`p-2 rounded-xl border transition cursor-pointer ${
                        shotOptionsOpen
                          ? 'bg-slate-800 border-slate-700 text-cyan-300'
                          : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                      title="Opciones de captura"
                    >
                      <Settings2 size={15} />
                    </button>

                    {shotOptionsOpen && (
                      <div className="absolute left-0 top-11 z-30 w-64 rounded-2xl bg-slate-900/95 border border-slate-800 shadow-2xl p-3.5 space-y-3 backdrop-blur-md">
                        {imgFormat === 'jpg' && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-300">Calidad JPG</span>
                              <span className="font-mono text-cyan-300">{jpgQuality}%</span>
                            </div>
                            <input
                              type="range"
                              min={50}
                              max={100}
                              value={jpgQuality}
                              onChange={(e) => setJpgQuality(Number(e.target.value))}
                              className="w-full accent-cyan-500"
                            />
                          </div>
                        )}
                        <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                          <span>Copiar al portapapeles</span>
                          <input
                            type="checkbox"
                            checked={copyToClipboard}
                            onChange={(e) => persistClipboardPref(e.target.checked)}
                            className="accent-cyan-500 w-4 h-4"
                          />
                        </label>
                        <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                          <span>Ocultar SnapTab</span>
                          <input
                            type="checkbox"
                            checked={hideOnCapture}
                            onChange={(e) => setHideOnCapture(e.target.checked)}
                            className="accent-cyan-500 w-4 h-4"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Last Shot Quick Actions */}
                {lastShot ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 font-mono">
                      {lastShot.width}x{lastShot.height} · {lastShot.item.format} ·{' '}
                      {formatBytes(lastShot.item.sizeBytes)}
                    </span>
                    <button
                      onClick={() => handleCopyFile(lastShot.item.path)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedPath === lastShot.item.path ? (
                        <Check size={13} className="text-emerald-400" />
                      ) : (
                        <Copy size={13} />
                      )}
                      Copiar
                    </button>
                    <button
                      onClick={() => RevealInExplorer(lastShot.item.path)}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                      title="Ver en carpeta"
                    >
                      <FolderOpen size={14} />
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    Atajo: <kbd className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">Ctrl + Alt + S</kbd>
                  </span>
                )}
              </div>
            )}

            {/* Main Minimalist Canvas */}
            {regionSnapshot ? (
              <ImageRegionSelector
                imageUrl={regionSnapshot.url}
                imgWidth={regionSnapshot.width}
                imgHeight={regionSnapshot.height}
                format={imgFormat}
                onConfirm={handleConfirmShotRegion}
                onCancel={() => setRegionSnapshot(null)}
              />
            ) : (
              <div
                onClick={() => {
                  setShotMenuOpen(false);
                  setShotOptionsOpen(false);
                }}
                className="flex-1 rounded-2xl border border-slate-800/70 bg-[#05080f] flex items-center justify-center overflow-hidden p-5"
              >
                {lastShot ? (
                  <img
                    src={lastShot.previewUrl}
                    alt={lastShot.item.name}
                    className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
                  />
                ) : (
                  <div className="text-center space-y-5 max-w-md">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-cyan-400">
                      <Camera size={22} />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-200">Nueva captura</p>
                      <p className="text-xs text-slate-500">
                        Elegi una opcion o presiona <span className="text-slate-300">Ctrl + Alt + S</span>
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={handleStartRegionScreenshot}
                        disabled={capturing}
                        className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 flex items-center gap-2 transition cursor-pointer"
                      >
                        <Crop size={14} className="text-cyan-400" />
                        Region
                      </button>
                      <button
                        onClick={handleOpenWindowPicker}
                        disabled={capturing}
                        className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 flex items-center gap-2 transition cursor-pointer"
                      >
                        <AppWindow size={14} className="text-cyan-400" />
                        Ventana
                      </button>
                      <button
                        onClick={() => runScreenshot({ mode: 'fullscreen' })}
                        disabled={capturing}
                        className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 flex items-center gap-2 transition cursor-pointer"
                      >
                        <Monitor size={14} className="text-cyan-400" />
                        Pantalla
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Compact Window Picker Modal */}
            {windowPickerOpen && (
              <div className="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-6">
                <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[75vh]">
                  <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Elegir ventana o pestana</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={refreshWindows}
                        disabled={loadingWindows}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-cyan-300 cursor-pointer"
                        title="Actualizar lista"
                      >
                        <RefreshCw size={13} className={loadingWindows ? 'animate-spin' : ''} />
                      </button>
                      <button
                        onClick={() => setWindowPickerOpen(false)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="p-3 border-b border-slate-800/80">
                    <div className="relative">
                      <Search size={13} className="absolute left-3 top-2.5 text-slate-500" />
                      <input
                        autoFocus
                        type="text"
                        value={windowSearch}
                        onChange={(e) => setWindowSearch(e.target.value)}
                        placeholder="Buscar ventana (Chrome, Edge, VS Code...)"
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/60"
                      />
                    </div>
                  </div>

                  <div className="p-2 overflow-y-auto space-y-1">
                    {filteredWindows.length === 0 ? (
                      <div className="text-xs text-slate-500 py-8 text-center">
                        No se encontraron ventanas abiertas.
                      </div>
                    ) : (
                      filteredWindows.map((w) => (
                        <button
                          key={w.id}
                          onClick={() => runScreenshot({ mode: 'window', windowId: w.id })}
                          className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-800/90 transition cursor-pointer flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {w.title}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {w.processName || 'Windows'} · {w.width}x{w.height}
                            </div>
                          </div>
                          {w.isBrowser && (
                            <span className="shrink-0 inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                              <Globe size={10} />
                              Navegador
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: VIDEO RECORDING */}
        {activeTab === 'record' && (
          <div className="flex-1 grid grid-cols-12 overflow-hidden">
            <section className="col-span-5 border-r border-slate-800/80 p-5 flex flex-col gap-4 overflow-y-auto">
              {/* Record Area Mode */}
              <div>
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Area de grabacion
                </label>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <button
                    disabled={recState !== 'idle'}
                    onClick={() => setRecordArea('full')}
                    className={`py-2.5 px-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
                      recordArea === 'full'
                        ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <Monitor size={15} />
                    Ventana / Pantalla
                  </button>
                  <button
                    disabled={recState !== 'idle'}
                    onClick={() => setRecordArea('region')}
                    className={`py-2.5 px-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
                      recordArea === 'region'
                        ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <Crop size={15} />
                    Por region
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 text-xs text-slate-300 leading-relaxed">
                {recordArea === 'region' ? (
                  <>
                    Primero elegis la <strong className="text-white">pantalla o ventana</strong> y
                    luego arrastras el recuadro exacto que queres grabar en el monitor de la derecha.
                  </>
                ) : (
                  <>
                    Al iniciar, Windows abrira el selector nativo para elegir la{' '}
                    <strong className="text-white">ventana del navegador</strong>, una{' '}
                    <strong className="text-white">aplicacion</strong> o la{' '}
                    <strong className="text-white">pantalla completa</strong> con audio.
                  </>
                )}
              </div>

              {/* Video Format */}
              <div>
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Formato de video
                </label>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  {(['mp4', 'webm'] as VideoFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      disabled={recState !== 'idle'}
                      onClick={() => setVideoFormat(fmt)}
                      className={`py-2.5 rounded-xl border text-xs font-bold uppercase transition cursor-pointer disabled:opacity-50 ${
                        videoFormat === fmt
                          ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      {fmt}
                      {fmt === 'mp4' && !mp4Supported && (
                        <span className="block text-[10px] font-normal text-amber-400 mt-0.5">
                          Fallback WebM
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* Video Quality */}
              <div>
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Calidad de nitidez
                </label>
                <div className="grid grid-cols-3 gap-2 mt-2">
                  {(
                    [
                      { id: 'standard', label: 'Estandar', sub: '5-8 Mbps' },
                      { id: 'high', label: 'Alta', sub: '10-14 Mbps' },
                      { id: 'ultra', label: 'Maxima', sub: '14-20 Mbps' },
                    ] as const
                  ).map((q) => (
                    <button
                      key={q.id}
                      disabled={recState !== 'idle'}
                      onClick={() => setVideoQuality(q.id)}
                      className={`py-2 px-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                        videoQuality === q.id
                          ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      {q.label}
                      <span className="block text-[10px] font-normal text-slate-400 mt-0.5">
                        {q.sub}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* FPS */}
              <div>
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Cuadros por segundo (FPS)
                </label>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  {([30, 60] as const).map((rate) => (
                    <button
                      key={rate}
                      disabled={recState !== 'idle'}
                      onClick={() => setFps(rate)}
                      className={`py-2.5 rounded-xl border text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                        fps === rate
                          ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      {rate} FPS
                    </button>
                  ))}
                </div>
              </div>

              {/* Audio toggles */}
              <div className="space-y-2.5">
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Audio
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-slate-900/60 border border-slate-800 cursor-pointer">
                  <span className="flex items-center gap-2 text-xs text-slate-200">
                    <Volume2 size={15} className="text-cyan-400" />
                    Audio del sistema / pestana
                  </span>
                  <input
                    type="checkbox"
                    disabled={recState !== 'idle'}
                    checked={systemAudio}
                    onChange={(e) => setSystemAudio(e.target.checked)}
                    className="accent-rose-500 w-4 h-4"
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-slate-900/60 border border-slate-800 cursor-pointer">
                  <span className="flex items-center gap-2 text-xs text-slate-200">
                    <Mic size={15} className="text-rose-400" />
                    Microfono
                  </span>
                  <input
                    type="checkbox"
                    disabled={recState !== 'idle'}
                    checked={micAudio}
                    onChange={(e) => setMicAudio(e.target.checked)}
                    className="accent-rose-500 w-4 h-4"
                  />
                </label>
                <label className="flex items-center justify-between px-1 pt-1 text-xs text-slate-300 cursor-pointer">
                  <span>Pasar a barra flotante al grabar</span>
                  <input
                    type="checkbox"
                    checked={autoCompact}
                    onChange={(e) => setAutoCompact(e.target.checked)}
                    className="accent-rose-500 w-4 h-4"
                  />
                </label>
              </div>

              {/* Recording Actions */}
              <div className="mt-auto space-y-2">
                {recState === 'idle' ? (
                  <button
                    onClick={handleStartRecording}
                    className="w-full py-3.5 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-lg shadow-rose-600/20 transition cursor-pointer"
                  >
                    {recordArea === 'region' ? <Crop size={17} /> : <Video size={17} />}
                    {recordArea === 'region' ? 'Seleccionar Region' : 'Iniciar Grabacion'}
                  </button>
                ) : recState === 'selecting' ? (
                  <button
                    onClick={handleCancelRegion}
                    className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    Cancelar seleccion de region
                  </button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={handleTogglePause}
                      disabled={recState === 'saving'}
                      className="py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      {recState === 'recording' ? <Pause size={15} /> : <Play size={15} />}
                      {recState === 'recording' ? 'Pausar' : 'Reanudar'}
                    </button>
                    <button
                      onClick={handleStopRecording}
                      disabled={recState === 'saving'}
                      className="py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <Square size={14} fill="currentColor" />
                      {recState === 'saving' ? 'Guardando...' : 'Detener'}
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-center text-slate-500">
                  Atajo global: <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">Ctrl + Alt + R</kbd>
                </p>
              </div>
            </section>

            {/* Right Live Video Preview / Region Selector */}
            <section className="col-span-7 p-6 flex flex-col bg-slate-950/40 overflow-hidden">
              {recState === 'selecting' && selectingStream ? (
                <RegionSelector
                  stream={selectingStream}
                  onConfirm={handleConfirmRegion}
                  onCancel={handleCancelRegion}
                />
              ) : (
                <>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Monitor en vivo
                    </h2>
                    {recState !== 'idle' && (
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            recState === 'recording' ? 'bg-rose-500 animate-pulse' : 'bg-amber-400'
                          }`}
                        />
                        <span className="font-mono text-sm font-semibold text-white">
                          {formatDuration(elapsedSec)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 rounded-2xl border border-slate-800 bg-[#05080f] flex items-center justify-center overflow-hidden p-4 relative">
                    <video
                      ref={previewVideoRef}
                      muted
                      playsInline
                      className={`max-w-full max-h-full rounded-lg ${
                        recState === 'idle' ? 'hidden' : 'block'
                      }`}
                    />
                    {recState === 'idle' && (
                      <div className="text-center max-w-xs space-y-2">
                        {recordArea === 'region' ? (
                          <Crop size={36} className="mx-auto text-slate-700" />
                        ) : (
                          <Video size={36} className="mx-auto text-slate-700" />
                        )}
                        <p className="text-sm font-medium text-slate-400">
                          {recordArea === 'region' ? 'Modo grabacion por region' : 'Sin grabacion activa'}
                        </p>
                        <p className="text-xs text-slate-500">
                          {recordArea === 'region' ? (
                            <>
                              Presiona <span className="text-slate-300">Seleccionar Region</span>{' '}
                              para elegir tu ventana o pantalla y dibujar el recuadro a grabar.
                            </>
                          ) : (
                            <>
                              Configura formato, FPS y audio a la izquierda y presiona{' '}
                              <span className="text-slate-300">Iniciar Grabacion</span>.
                            </>
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: HISTORY */}
        {activeTab === 'history' && (
          <div className="flex-1 flex flex-col overflow-hidden p-6 gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {(
                  [
                    ['all', 'Todos'],
                    ['image', 'Screenshots'],
                    ['video', 'Videos'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setHistoryFilter(id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      historyFilter === id
                        ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="text-xs text-slate-400 bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 max-w-sm truncate">
                  {config?.outputDir}
                </div>
                <button
                  onClick={handleChangeFolder}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings2 size={13} />
                  Cambiar carpeta
                </button>
                <button
                  onClick={refreshHistory}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  title="Actualizar"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {filteredHistory.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 border border-dashed border-slate-800 rounded-2xl">
                  <History size={34} className="mb-2 text-slate-700" />
                  <p className="text-sm">Todavia no hay archivos en esta carpeta.</p>
                </div>
              ) : (
                filteredHistory.map((item) => (
                  <div
                    key={item.path}
                    className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800/80 hover:border-slate-700 flex items-center justify-between gap-4 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                          item.kind === 'video'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-cyan-500/15 text-cyan-400'
                        }`}
                      >
                        {item.kind === 'video' ? <Video size={18} /> : <Camera size={18} />}
                      </div>

                      <div className="min-w-0 flex-1">
                        {renamingPath === item.path ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleRenameSubmit(item.path);
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onBlur={() => handleRenameSubmit(item.path)}
                              className="px-2 py-1 rounded bg-slate-950 border border-cyan-500/60 text-xs text-white w-64 focus:outline-none"
                            />
                          </form>
                        ) : (
                          <p className="text-sm font-medium text-slate-100 truncate">{item.name}</p>
                        )}
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                          <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-mono">
                            {item.format}
                          </span>
                          <span>{formatBytes(item.sizeBytes)}</span>
                          <span>·</span>
                          <span>{new Date(item.modTime).toLocaleString()}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.kind === 'image' && (
                        <button
                          onClick={() => handleCopyFile(item.path)}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                          title="Copiar imagen al portapapeles"
                        >
                          {copiedPath === item.path ? (
                            <Check size={14} className="text-emerald-400" />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                      )}
                      <button
                        onClick={() => OpenMediaFile(item.path)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                        title="Abrir"
                      >
                        <ExternalLink size={14} />
                      </button>
                      <button
                        onClick={() => RevealInExplorer(item.path)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                        title="Mostrar en el Explorador"
                      >
                        <FolderOpen size={14} />
                      </button>
                      <button
                        onClick={() => {
                          setRenamingPath(item.path);
                          setRenameValue(item.name);
                        }}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                        title="Renombrar"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        onClick={() => handleDelete(item.path)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-rose-600/80 text-slate-400 hover:text-white transition cursor-pointer"
                        title="Eliminar"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 px-4 py-2.5 rounded-xl text-xs font-medium shadow-2xl border backdrop-blur-md transition ${
            toast.kind === 'err'
              ? 'bg-rose-950/90 border-rose-500/50 text-rose-200'
              : 'bg-slate-900/95 border-cyan-500/40 text-cyan-100'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
