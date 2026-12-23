import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type DragEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import {
  extractRecruitTagsFromImage,
  type OcrProgress,
  type OcrResult,
} from '../ocr/ocrEngine.ts';
import type { RecruitTag } from '../types.ts';

interface PasteDropZoneProps {
  onTagsDetected: (tags: RecruitTag[]) => void;
}

const ACCEPTED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

type OcrExtractionOutcome =
  { ok: true; result: OcrResult } | { ok: false; errorMessage: string };

async function runOcrExtraction(
  blob: Blob,
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrExtractionOutcome> {
  try {
    const result = await extractRecruitTagsFromImage(blob, onProgress);
    return { ok: true, result };
  } catch (err) {
    console.error('OCR failed:', err);
    return {
      ok: false,
      errorMessage:
        err instanceof Error
          ? err.message
          : '画像解析中にエラーが発生しました。',
    };
  }
}

export function PasteDropZone({ onTagsDetected }: PasteDropZoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);

  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<OcrResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDebug, setShowDebug] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleImageBlob = async (blob: Blob) => {
    if (busyRef.current) return;
    if (blob.type && !ACCEPTED_MIME_TYPES.has(blob.type)) {
      setError('PNG / JPEG / WebP 形式の画像を使用してください。');
      return;
    }

    busyRef.current = true;
    setError(null);
    setLastResult(null);
    setShowDebug(false);

    const objectUrl = URL.createObjectURL(blob);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return objectUrl;
    });

    const outcome = await runOcrExtraction(blob, setProgress);
    busyRef.current = false;
    setProgress(null);

    if (outcome.ok) {
      setLastResult(outcome.result);
      if (outcome.result.tags.length > 0) {
        onTagsDetected(outcome.result.tags);
      } else {
        setError(
          'タグを認識できませんでした。下のデバッグ表示で検出領域を確認するか、手動でタグを選択してください。',
        );
      }
    } else {
      setError(outcome.errorMessage);
    }
  };

  const onPasteImage = useEffectEvent((file: File) => {
    void handleImageBlob(file);
  });

  // Global Ctrl+V paste handler so the user can paste a screenshot anywhere on the page
  useEffect(() => {
    const onWindowPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;

      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            onPasteImage(file);
            return;
          }
        }
      }
    };

    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, []);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleImageBlob(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleImageBlob(file);
    }
  };

  const handleClearPreview = () => {
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLastResult(null);
    setError(null);
    setShowDebug(false);
  };

  const isProcessing = progress !== null;

  return (
    <section
      aria-label="スクリーンショット貼り付け解析"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`rounded-xl border border-dashed p-4 transition-colors ${
        isDragging
          ? 'border-amber-400 bg-amber-400/10'
          : 'border-zinc-700/80 bg-zinc-900/60 hover:border-zinc-600'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-400/30 bg-amber-400/10 text-amber-300">
            {isProcessing ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <ClipboardPaste className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                スクショ貼り付けでタグ自動選択
              </h2>
              <kbd className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                Ctrl + V
              </kbd>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              公開求人画面のスクショ（全画面・タグ部分の切り抜き両対応）をこのままペースト、またはドラッグ＆ドロップ。解析はブラウザ内で完結します。
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-700 disabled:opacity-50 cursor-pointer"
          >
            <ImagePlus className="h-4 w-4" />
            <span>画像を選択</span>
          </button>
        </div>
      </div>

      {isProcessing && (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-amber-200">
            <span>{progress.message}</span>
            <span>{Math.round(progress.progress * 100)}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-amber-400 transition-all duration-150"
              style={{
                width: `${Math.max(8, Math.round(progress.progress * 100))}%`,
              }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {(previewUrl || lastResult) && !isProcessing && (
        <div className="mt-3 space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {previewUrl && (
              <img
                src={previewUrl}
                alt="解析したスクリーンショット"
                className="h-16 w-28 shrink-0 rounded border border-zinc-800 object-cover"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              {lastResult && lastResult.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span className="font-medium text-emerald-300">
                    {lastResult.tags.length}件のタグを検出（
                    {(lastResult.durationMs / 1000).toFixed(1)}秒）:
                  </span>
                  {lastResult.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-200"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              {lastResult &&
                lastResult.tags.length < 5 &&
                lastResult.tags.length > 0 && (
                  <p className="text-[11px] text-zinc-400">
                    不足しているタグがあれば下のボタンから手動で追加してください。
                  </p>
                )}
              {lastResult && (
                <button
                  type="button"
                  onClick={() => setShowDebug((v) => !v)}
                  className="text-[11px] text-zinc-500 underline underline-offset-2 hover:text-zinc-300 cursor-pointer"
                >
                  {showDebug
                    ? 'OCR デバッグ情報を隠す'
                    : `OCR デバッグ情報を確認（検出ボタン ${lastResult.boxes.length} 件）`}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleClearPreview}
              aria-label="プレビューを閉じる"
              className="self-start rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {showDebug && lastResult && (
            <div className="space-y-2 border-t border-zinc-800 pt-2.5">
              {lastResult.boxes.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {lastResult.boxes.map((box) => (
                    <div
                      key={box.label}
                      className="rounded border border-zinc-800 bg-zinc-900 p-1.5 text-[11px]"
                    >
                      <img
                        src={box.previewDataUrl}
                        alt={box.label}
                        className="h-10 max-w-36 rounded border border-zinc-700 bg-white object-contain"
                      />
                      <div className="mt-1 font-mono text-zinc-400">
                        {box.rawText || '(空)'}
                      </div>
                      <div
                        className={
                          box.matchedTag
                            ? 'font-semibold text-amber-300'
                            : 'text-zinc-600'
                        }
                      >
                        → {box.matchedTag ?? '一致なし'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <pre className="max-h-36 overflow-auto rounded border border-zinc-800 bg-zinc-900 p-2 font-mono text-[11px] whitespace-pre-wrap text-zinc-400">
                {lastResult.rawText || '(空)'}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
