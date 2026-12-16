import { getAppVersionInfo, type AppVersionInfo } from '../native/YtmDownloader';

export const GITHUB_REPO_OWNER = 'Potoly';
export const GITHUB_REPO_NAME = 'potlyfy';
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;

export interface GitHubUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  releaseName: string;
  releaseNotes: string;
  htmlUrl: string;
  apkUrl: string;
  apkName: string;
  apkSizeMb: number;
  hasUpdate: boolean;
  abiMatched: string;
}

function parseSemver(raw: string): [number, number, number] {
  const clean = raw.trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const [lMaj, lMin, lPat] = parseSemver(latest);
  const [cMaj, cMin, cPat] = parseSemver(current);
  if (lMaj !== cMaj) return lMaj > cMaj;
  if (lMin !== cMin) return lMin > cMin;
  return lPat > cPat;
}

interface GitHubAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

function pickBestApkAsset(
  assets: GitHubAsset[],
  verInfo: AppVersionInfo
): { asset: GitHubAsset | null; abiMatched: string } {
  const apks = assets.filter(
    (a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url
  );
  if (apks.length === 0) return { asset: null, abiMatched: '' };

  if (verInfo.is64Bit) {
    const arm64 = apks.find((a) => /arm64|v8a|64bit/i.test(a.name || ''));
    if (arm64) return { asset: arm64, abiMatched: 'arm64 (64-bit)' };
  } else {
    const bit32 = apks.find((a) => /32bit|armeabi|v7a/i.test(a.name || ''));
    if (bit32) return { asset: bit32, abiMatched: '32-bit' };
  }

  const universal = apks.find((a) => /universal/i.test(a.name || ''));
  if (universal) return { asset: universal, abiMatched: 'universal' };

  return { asset: apks[0], abiMatched: verInfo.primaryAbi };
}

/**
 * Checks GitHub Releases (`Potoly/potlyfy`) for a newer Potlyfy APK matching this device's CPU ABI.
 */
export async function checkForGitHubUpdate(): Promise<GitHubUpdateInfo> {
  const verInfo = await getAppVersionInfo();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(GITHUB_LATEST_RELEASE_API, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Potlyfy/${verInfo.versionName}`,
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`GitHub respondeu HTTP ${resp.status}`);
    }
    const json = await resp.json();
    const tagName = String(json?.tag_name || '').trim();
    const latestVersion = tagName.replace(/^v/i, '');
    const assets: GitHubAsset[] = Array.isArray(json?.assets) ? json.assets : [];
    const { asset, abiMatched } = pickBestApkAsset(assets, verInfo);
    const hasUpdate = Boolean(
      latestVersion && isNewerVersion(latestVersion, verInfo.versionName) && asset?.browser_download_url
    );

    return {
      currentVersion: verInfo.versionName,
      latestVersion: latestVersion || verInfo.versionName,
      tagName: tagName || `v${verInfo.versionName}`,
      releaseName: String(json?.name || tagName || `Potlyfy v${latestVersion}`).trim(),
      releaseNotes: String(json?.body || '').trim(),
      htmlUrl: String(json?.html_url || GITHUB_RELEASES_PAGE),
      apkUrl: asset?.browser_download_url || '',
      apkName: asset?.name || `Potlyfy-v${latestVersion}.apk`,
      apkSizeMb: asset?.size ? Math.round((asset.size / (1024 * 1024)) * 10) / 10 : 0,
      hasUpdate,
      abiMatched,
    };
  } finally {
    clearTimeout(timer);
  }
}
