'use client';

import { ImagePlus } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { createContext, useContext, useState, useRef, useCallback, useLayoutEffect } from 'react';
import { api } from '@/lib/api';
import { resolveAssetUrl } from '@/lib/resolve-asset-url';

export const ImageUploadContext = createContext<((signal: AbortSignal) => () => void) | null>(null);

// Track only this editor's uploads, including replacements that still show the old image.
export function useImageUploadGuard(notify: (message: string) => void) {
  const active = useRef(new Set<AbortSignal>());
  const [isUploading, setIsUploading] = useState(false);
  const trackUpload = useCallback((signal: AbortSignal) => {
    const uploads = active.current;
    uploads.add(signal);
    setIsUploading(true);
    return () => {
      uploads.delete(signal);
      setIsUploading(uploads.size > 0);
    };
  }, []);

  function uploadsPending() {
    if (![...active.current].some(signal => !signal.aborted)) return false;
    notify('圖片正在上傳，請等上傳完成後再試。');
    return true;
  }
  return { trackUpload, uploadsPending, isUploading };
}

interface ImageUploaderProps {
  /** Current image URL (from server) */
  value?: string;
  /** Called when upload succeeds with the new URL */
  onChange: (url: string | undefined) => void;
  /** Compact mode for inline usage (question images) */
  compact?: boolean;
  /** Label text */
  label?: string;
}

export function ImageUploader({ value, onChange, compact = false, label = '圖片' }: ImageUploaderProps) {
  const trackUpload = useContext(ImageUploadContext);
  const [upload, setUpload] = useState<AbortSignal | null>(null);
  const uploading = !!upload;
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const pending = useRef<AbortController | null>(null);
  const applyImage = useRef(onChange);

  // Keep the guard until React commits the updated image, not just the HTTP response.
  useLayoutEffect(() => {
    if (upload) return trackUpload?.(upload);
  }, [upload, trackUpload]);

  // Keep edits made while the file is in flight, but discard it if the image itself changed.
  useLayoutEffect(() => { applyImage.current = onChange; }, [onChange]);
  useLayoutEffect(() => () => pending.current?.abort(), [value]);

  const handleFileChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.currentTarget.value = '';
    pending.current?.abort();
    setUpload(null);

    // Client-side validation
    if (file.size > 5 * 1024 * 1024) {
      setError('圖片不能超過 5MB');
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'].includes(file.type)) {
      setError('僅支援 JPEG, PNG, GIF, WebP, SVG');
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setUpload(controller.signal);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const { data } = await api.post<{ success: boolean; data: { url: string } }>(
        '/upload/image',
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' }, signal: controller.signal },
      );
      if (!controller.signal.aborted) applyImage.current(data.data.url);
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? '上傳失敗';
      setError(msg);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setUpload(null);
      }
    }
  }, []);

  const handleRemove = useCallback(() => {
    pending.current?.abort();
    setUpload(null);
    setError(null);
    onChange(undefined);
  }, [onChange]);

  if (compact) {
    return (
      <div className="space-y-1">
        {label && <span className="text-xs text-muted-foreground">{label}</span>}
        {value ? (
          <div className="relative group rounded-md overflow-hidden border border-border">
            <img
              referrerPolicy="no-referrer" src={resolveAssetUrl(value)}
              alt="已上傳圖片"
              className="w-full h-24 object-cover"
            />
            <div className="absolute inset-0 bg-black/40 sm:[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="text-xs text-white bg-white/20 rounded px-2 py-1 hover:bg-white/30"
              >
                換圖
              </button>
              <button
                type="button"
                onClick={handleRemove}
                className="text-xs text-white bg-red-500/60 rounded px-2 py-1 hover:bg-red-500/80"
              >
                移除
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="w-full h-20 rounded-md border-2 border-dashed border-border flex items-center justify-center text-xs text-muted-foreground hover:border-primary/50 hover:text-primary transition-colors disabled:opacity-50"
          >
            {uploading ? '上傳中…' : '+ 上傳圖片'}
          </button>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp,image/svg+xml"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium">{label}</label>
      {value ? (
        <div className="relative group rounded-lg overflow-hidden border border-border">
          <img
            referrerPolicy="no-referrer" src={resolveAssetUrl(value)}
            alt="封面圖片"
            className="w-full h-40 object-cover"
          />
          <div className="absolute inset-0 bg-black/40 sm:[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="text-sm text-white bg-white/20 rounded-md px-3 py-1.5 hover:bg-white/30"
            >
              更換圖片
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="text-sm text-white bg-red-500/60 rounded-md px-3 py-1.5 hover:bg-red-500/80"
            >
              移除
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="w-full h-32 rounded-lg border-2 border-dashed border-border flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground hover:border-primary/50 hover:text-primary transition-colors disabled:opacity-50"
        >
          <InlineIcon icon={ImagePlus} size={32} />
          {uploading ? '上傳中…' : '點擊上傳圖片'}
          <span className="text-xs">支援 JPEG, PNG, GIF, WebP, SVG（最大 5MB）</span>
        </button>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp,image/svg+xml"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  );
}
