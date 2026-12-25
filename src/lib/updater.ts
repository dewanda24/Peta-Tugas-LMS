import type { UpdateInfo } from '../types';

const UPDATE_CACHE_KEY = 'lms_study_map_update_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function getCurrentExtensionVersion(): string {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
      return chrome.runtime.getManifest().version || '1.1.0';
    }
  } catch {
    // ignore
  }
  return '1.1.0';
}

function isSafeUpdateUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export async function loadCachedUpdateInfo(): Promise<UpdateInfo | null> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const res = await chrome.storage.local.get(UPDATE_CACHE_KEY);
      return (res[UPDATE_CACHE_KEY] as UpdateInfo | undefined) || null;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function saveCachedUpdateInfo(info: UpdateInfo): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [UPDATE_CACHE_KEY]: info });
    }
  } catch {
    // ignore
  }
}

export async function checkForExtensionUpdate(
  manifestUrl: string,
  force = false,
): Promise<UpdateInfo> {
  const currentVersion = getCurrentExtensionVersion();
  const safeUrl = isSafeUpdateUrl(manifestUrl);
  if (!safeUrl) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      checkedAt: new Date().toISOString(),
      error: 'URL manifest update harus menggunakan HTTPS yang valid.',
    };
  }

  if (!force) {
    const cached = await loadCachedUpdateInfo();
    if (cached && cached.checkedAt && Date.now() - new Date(cached.checkedAt).getTime() < CACHE_TTL_MS) {
      return cached;
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(safeUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      version?: string;
      downloadUrl?: string;
      changelog?: string[];
      releasedAt?: string;
    };
    const latestVersion = typeof data.version === 'string' && data.version.trim() ? data.version.trim() : currentVersion;
    const info: UpdateInfo = {
      currentVersion,
      latestVersion,
      hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
      downloadUrl: isSafeUpdateUrl(data.downloadUrl),
      changelog: Array.isArray(data.changelog) ? data.changelog.slice(0, 8).map(String) : undefined,
      releasedAt: typeof data.releasedAt === 'string' ? data.releasedAt : undefined,
      checkedAt: new Date().toISOString(),
    };
    await saveCachedUpdateInfo(info);
    return info;
  } catch (err) {
    const fallback: UpdateInfo = {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      checkedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Gagal mengecek update.',
    };
    return fallback;
  }
}
