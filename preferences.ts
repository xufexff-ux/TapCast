export type ProfilePostLayout = 'grid' | 'list';

export interface LiveViewerPrefs {
  muteAudio: boolean;
  showGiftBanners: boolean;
}

const SAVED_POSTS_EVENT = 'tapcast:saved-posts-changed';
const WALLET_HIDE_KEY = 'tapcast_wallet_hide_balances';
const LIVE_MUTE_KEY = 'tapcast_live_mute_audio';
const LIVE_GIFT_BANNERS_KEY = 'tapcast_live_show_gift_banners';
const PROFILE_LAYOUT_KEY = 'tapcast_profile_post_layout';
const NOTIF_SOUNDS_KEY = 'tapcast_notification_sounds';

function savedKey(uid: string): string {
  return `tapcast_saved_posts_${uid}`;
}

export function getSavedPostIds(uid: string): string[] {
  if (!uid) return [];
  try {
    const raw = window.localStorage.getItem(savedKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function toggleSavedPostId(uid: string, postId: string): { ids: string[]; saved: boolean } {
  const current = getSavedPostIds(uid);
  const exists = current.includes(postId);
  const next = exists ? current.filter((id) => id !== postId) : [postId, ...current].slice(0, 200);
  try {
    window.localStorage.setItem(savedKey(uid), JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SAVED_POSTS_EVENT, { detail: { uid, ids: next } }));
  } catch {
    // ignore storage quota errors
  }
  return { ids: next, saved: !exists };
}

export function subscribeSavedPosts(uid: string, cb: (ids: string[]) => void): () => void {
  const onLocal = (event: Event) => {
    const detail = (event as CustomEvent<{ uid: string; ids: string[] }>).detail;
    if (detail && detail.uid === uid) {
      cb(detail.ids);
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === savedKey(uid)) {
      cb(getSavedPostIds(uid));
    }
  };
  window.addEventListener(SAVED_POSTS_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SAVED_POSTS_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

export function getHideWalletBalances(): boolean {
  try {
    return window.localStorage.getItem(WALLET_HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setHideWalletBalances(hidden: boolean): void {
  try {
    window.localStorage.setItem(WALLET_HIDE_KEY, hidden ? '1' : '0');
  } catch {
    // ignore
  }
}

export function getLiveViewerPrefs(): LiveViewerPrefs {
  try {
    const muteAudio = window.localStorage.getItem(LIVE_MUTE_KEY) === '1';
    const bannersRaw = window.localStorage.getItem(LIVE_GIFT_BANNERS_KEY);
    return {
      muteAudio,
      showGiftBanners: bannersRaw === null ? true : bannersRaw === '1',
    };
  } catch {
    return { muteAudio: false, showGiftBanners: true };
  }
}

export function setLiveViewerPrefs(prefs: LiveViewerPrefs): void {
  try {
    window.localStorage.setItem(LIVE_MUTE_KEY, prefs.muteAudio ? '1' : '0');
    window.localStorage.setItem(LIVE_GIFT_BANNERS_KEY, prefs.showGiftBanners ? '1' : '0');
  } catch {
    // ignore
  }
}

export function getProfilePostLayout(): ProfilePostLayout {
  try {
    return window.localStorage.getItem(PROFILE_LAYOUT_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function setProfilePostLayout(layout: ProfilePostLayout): void {
  try {
    window.localStorage.setItem(PROFILE_LAYOUT_KEY, layout);
  } catch {
    // ignore
  }
}

export function resetViewPreferences(): void {
  try {
    window.localStorage.removeItem(WALLET_HIDE_KEY);
    window.localStorage.removeItem(LIVE_MUTE_KEY);
    window.localStorage.removeItem(LIVE_GIFT_BANNERS_KEY);
    window.localStorage.removeItem(PROFILE_LAYOUT_KEY);
    window.localStorage.removeItem(NOTIF_SOUNDS_KEY);
  } catch {
    // ignore
  }
}
