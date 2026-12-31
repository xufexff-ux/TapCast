export type UploadFolder =
  | 'tapcast/pfp'
  | 'tapcast/posts'
  | 'tapcast/deposits'
  | 'tapcast/kyc';

const CLOUD_NAME = 'dkrcsofok';
const UPLOAD_PRESET = 'Yaana_preset';
const UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`;
const VIDEO_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/video/upload`;
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB for images
const MAX_VIDEO_BYTES = 60 * 1024 * 1024; // 60 MB max raw video before auto-trim to 10s
const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB max voice note
export const MAX_BANNER_VIDEO_SECONDS = 10;
export const MAX_VOICE_SECONDS = 60;

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/mov',
  'video/ogg',
]);

export type BannerVideoFocus = 'top' | 'center' | 'bottom';

export interface BannerVideoTrim {
  startSec: number;
  endSec: number;
  shouldTrim: boolean;
}

export function isVideoBannerUrl(url?: string | null): boolean {
  if (!url) return false;
  const clean = url.split('?')[0].split('#')[0].toLowerCase();
  if (clean.includes('/video/upload/')) return true;
  return /\.(mp4|webm|mov|m4v|ogv)$/.test(clean);
}

export function applyVideoBannerFocus(
  url: string,
  focus: BannerVideoFocus,
  trim?: BannerVideoTrim
): string {
  if (!url) return url;
  const marker = '/video/upload/';
  const idx = url.indexOf(marker);
  if (idx === -1) return url;

  const parts: string[] = [];
  if (trim?.shouldTrim) {
    const start = Math.max(0, Math.round(trim.startSec * 10) / 10);
    const end = Math.min(
      start + MAX_BANNER_VIDEO_SECONDS,
      Math.max(start + 0.5, Math.round(trim.endSec * 10) / 10)
    );
    parts.push(`so_${start}`, `eo_${end}`);
  }
  if (focus === 'top') {
    parts.push('c_fill,ar_3:1,g_north');
  } else if (focus === 'bottom') {
    parts.push('c_fill,ar_3:1,g_south');
  }
  if (trim?.shouldTrim) {
    parts.push('q_auto:good');
  }

  if (parts.length === 0) return url;
  const before = url.slice(0, idx + marker.length);
  const after = url.slice(idx + marker.length);
  if (after.startsWith('so_') || after.startsWith('c_fill,')) return url;
  return `${before}${parts.join(',')}/${after}`;
}

export function validateImageFile(file: File): string | null {
  if (!file) return 'Please choose an image file.';
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/') || !mime.startsWith('image/')) {
    return 'Only photo uploads are supported. Videos are not allowed.';
  }
  if (!ALLOWED_IMAGE_TYPES.has(mime)) {
    return 'Unsupported photo format. Please use JPG, PNG, or WebP.';
  }
  if (file.size > MAX_BYTES) {
    return 'Photo is too large. Maximum file size is 10 MB.';
  }
  return null;
}

export function validateVideoFile(file: File): string | null {
  if (!file) return 'Please choose a video file.';
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const looksLikeVideo =
    mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext);
  if (!looksLikeVideo) {
    return 'Please choose a valid video file (MP4, WebM, or MOV).';
  }
  if (mime && !ALLOWED_VIDEO_TYPES.has(mime) && !mime.startsWith('video/')) {
    return 'Unsupported video format. Please use MP4, WebM, or MOV.';
  }
  if (file.size > MAX_VIDEO_BYTES) {
    return 'Video file is too large. Please keep it under 60 MB.';
  }
  return null;
}

export function readVideoDurationSeconds(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Could not read video length. Please try an MP4 or WebM clip.'));
    }, 10000);

    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const duration = video.duration;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0) {
        reject(new Error('Could not read video length. Please try a different clip.'));
        return;
      }
      resolve(duration);
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Could not open this video. Please try MP4 or WebM.'));
    };

    video.src = url;
  });
}

export async function uploadImageAsset(file: File, folder: UploadFolder): Promise<string> {
  const validationError = validateImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', UPLOAD_PRESET);
  formData.append('folder', folder);

  let response: Response;
  try {
    response = await fetch(UPLOAD_URL, {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new Error('Could not upload photo right now. Check your connection and try again.');
  }

  if (!response.ok) {
    throw new Error('Photo upload failed. Please try a different image.');
  }

  const payload = (await response.json()) as { secure_url?: string };
  if (!payload.secure_url || !payload.secure_url.startsWith('https://')) {
    throw new Error('Photo upload did not return a valid link.');
  }
  return payload.secure_url;
}

export async function uploadVideoAsset(file: File, folder: UploadFolder): Promise<string> {
  const validationError = validateVideoFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', UPLOAD_PRESET);
  formData.append('folder', folder);
  formData.append('resource_type', 'video');

  let response: Response;
  try {
    response = await fetch(VIDEO_UPLOAD_URL, {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new Error('Could not upload video right now. Check your connection and try again.');
  }

  if (!response.ok) {
    throw new Error('Video upload failed. Please try a different MP4 or WebM clip.');
  }

  const payload = (await response.json()) as { secure_url?: string };
  if (!payload.secure_url || !payload.secure_url.startsWith('https://')) {
    throw new Error('Video upload did not return a valid link.');
  }
  return payload.secure_url;
}

export function validateAudioFile(file: Blob): string | null {
  if (!file || file.size === 0) return 'Please record a voice note first.';
  if (file.size > MAX_AUDIO_BYTES) {
    return 'Voice note is too large. Please keep it under 10 MB.';
  }
  return null;
}

export async function uploadAudioAsset(blob: Blob, folder: UploadFolder = 'tapcast/posts'): Promise<string> {
  const err = validateAudioFile(blob);
  if (err) throw new Error(err);

  const mime = (blob.type || 'audio/webm').toLowerCase();
  const ext = mime.includes('mp4') || mime.includes('m4a')
    ? 'm4a'
    : mime.includes('ogg')
      ? 'ogg'
      : mime.includes('wav')
        ? 'wav'
        : mime.includes('mpeg') || mime.includes('mp3')
          ? 'mp3'
          : 'webm';
  const file =
    blob instanceof File ? blob : new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', UPLOAD_PRESET);
  formData.append('folder', folder);
  formData.append('resource_type', 'video');

  let response: Response;
  try {
    response = await fetch(VIDEO_UPLOAD_URL, {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new Error('Could not upload voice note right now. Check your connection and try again.');
  }

  if (!response.ok) {
    throw new Error('Voice note upload failed. Please try recording again.');
  }

  const payload = (await response.json()) as { secure_url?: string };
  if (!payload.secure_url || !payload.secure_url.startsWith('https://')) {
    throw new Error('Voice note upload did not return a valid link.');
  }
  return payload.secure_url;
}

