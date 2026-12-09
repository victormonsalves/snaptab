import React, { useEffect, useRef, useState } from 'react';
import { Crop, Video, X, RotateCcw } from 'lucide-react';
import { CropRect } from '../lib/recorder';

interface RegionSelectorProps {
  stream: MediaStream;
  onConfirm: (crop: CropRect) => void;
  onCancel: () => void;
}

export function RegionSelector({ stream, onConfirm, onCancel }: RegionSelectorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [videoDims, setVideoDims] = useState({ width: 1280, height: 720 });
  const [crop, setCrop] = useState<CropRect>({ x: 0.15, y: 0.15, width: 0.7, height: 0.7 });
  const [dragging, setDragging] = useState(false);
  const startPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.srcObject = stream;
    v.play().catch(() => {});
    const onMeta = () => {
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        setVideoDims({ width: v.videoWidth, height: v.videoHeight });
      }
    };
    v.addEventListener('loadedmetadata', onMeta);
    onMeta();
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.srcObject = null;
    };
  }, [stream]);

  const toNormalized = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, (clientY - r.top) / r.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormalized(e.clientX, e.clientY);
    startPtRef.current = pt;
    setDragging(true);
    setCrop({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !startPtRef.current) return;
    const pt = toNormalized(e.clientX, e.clientY);
    const x = Math.min(startPtRef.current.x, pt.x);
    const y = Math.min(startPtRef.current.y, pt.y);
    const width = Math.abs(pt.x - startPtRef.current.x);
    const height = Math.abs(pt.y - startPtRef.current.y);
    setCrop({ x, y, width, height });
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    startPtRef.current = null;
  };

  const pxW = Math.round(crop.width * videoDims.width);
  const pxH = Math.round(crop.height * videoDims.height);
  const pxX = Math.round(crop.x * videoDims.width);
  const pxY = Math.round(crop.y * videoDims.height);
  const isValid = pxW >= 32 && pxH >= 32;

  return (
    <div className="flex-1 flex flex-col gap-3 overflow-hidden">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-cyan-300 font-medium">
          <Crop size={14} />
          <span>Arrastra con el mouse sobre la vista previa para dibujar la region a grabar</span>
        </div>
        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
          {pxW} x {pxH} px (X:{pxX}, Y:{pxY})
        </span>
      </div>

      {/* Interactive Video Stage */}
      <div className="flex-1 rounded-2xl border border-slate-800 bg-[#05080f] flex items-center justify-center overflow-hidden p-3">
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="relative inline-block max-w-full max-h-full cursor-crosshair select-none overflow-hidden rounded-lg"
          style={{ aspectRatio: `${videoDims.width} / ${videoDims.height}` }}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            className="w-full h-full block pointer-events-none"
          />

          {/* Selection Box with dark outer mask */}
          {crop.width > 0.005 && crop.height > 0.005 && (
            <div
              className="absolute border-2 border-rose-500 pointer-events-none"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
                boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.72)',
              }}
            >
              {/* Corner handles */}
              <span className="absolute -top-1 -left-1 w-2.5 h-2.5 bg-white border-2 border-rose-500 rounded-xs" />
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-white border-2 border-rose-500 rounded-xs" />
              <span className="absolute -bottom-1 -left-1 w-2.5 h-2.5 bg-white border-2 border-rose-500 rounded-xs" />
              <span className="absolute -bottom-1 -right-1 w-2.5 h-2.5 bg-white border-2 border-rose-500 rounded-xs" />

              {/* Dimension pill */}
              <div className="absolute -top-7 left-0 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-mono font-semibold whitespace-nowrap shadow">
                {pxW} x {pxH}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setCrop({ x: 0, y: 0, width: 1, height: 1 })}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw size={12} />
            Todo
          </button>
          <button
            onClick={() => setCrop({ x: 0.15, y: 0.15, width: 0.7, height: 0.7 })}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
          >
            Centro 70%
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <X size={14} />
            Cancelar
          </button>
          <button
            disabled={!isValid}
            onClick={() => onConfirm(crop)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 shadow-lg shadow-rose-600/20 cursor-pointer"
          >
            <Video size={14} />
            Grabar esta region
          </button>
        </div>
      </div>
    </div>
  );
}
