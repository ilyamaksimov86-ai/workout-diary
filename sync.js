// Private GitHub repository auto-sync with SHA conflict guard.
// Never sends data to third parties; communicates directly with api.github.com using user's fine-grained PAT.

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function isGitHubConfigured(settings) {
  return Boolean((settings?.ghToken || '').trim() && (settings?.ghRepo || '').trim());
}

async function ghFetch(token, path, options = {}) {
  return fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
}

export async function pullRemoteDataset(settings) {
  const repo = settings.ghRepo.trim();
  const filePath = (settings.ghPath || 'data.json').trim();
  const res = await ghFetch(
    settings.ghToken,
    `/repos/${repo}/contents/${encodeURIComponent(filePath)}?t=${Date.now()}`
  );
  if (res.status === 404) {
    return { status: 'not_found', sha: '', payload: null };
  }
  if (!res.ok) {
    throw new Error(`GitHub HTTP ${res.status}`);
  }
  const meta = await res.json();
  if (!meta.content) throw new Error('Пустой файл в GitHub');
  const payload = JSON.parse(base64ToUtf8(meta.content));
  return { status: 'ok', sha: meta.sha || '', payload };
}

export async function pushRemoteDataset(settings, canonicalPayload, { forceOverwrite = false } = {}) {
  const repo = settings.ghRepo.trim();
  const filePath = (settings.ghPath || 'data.json').trim();

  let currentSha = '';
  const headRes = await ghFetch(
    settings.ghToken,
    `/repos/${repo}/contents/${encodeURIComponent(filePath)}?t=${Date.now()}`
  );
  if (headRes.ok) {
    const meta = await headRes.json();
    currentSha = meta.sha || '';
    if (!forceOverwrite && settings.ghRemoteSha && currentSha && currentSha !== settings.ghRemoteSha) {
      const remotePayload = meta.content ? JSON.parse(base64ToUtf8(meta.content)) : null;
      return { status: 'conflict', sha: currentSha, remotePayload };
    }
  } else if (headRes.status !== 404) {
    throw new Error(`GitHub HTTP ${headRes.status}`);
  }

  const envelope = {
    ...canonicalPayload,
    _sync: {
      updated_at: Date.now(),
    },
  };
  const content = utf8ToBase64(JSON.stringify(envelope, null, 2));
  const sessionsCount = (canonicalPayload.sessions || []).length;
  const putRes = await ghFetch(
    settings.ghToken,
    `/repos/${repo}/contents/${encodeURIComponent(filePath)}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        message: `Workout Diary sync (${sessionsCount} sessions)`,
        content,
        ...(currentSha ? { sha: currentSha } : {}),
      }),
    }
  );
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(`HTTP ${putRes.status}${errText ? ': ' + errText.slice(0, 90) : ''}`);
  }
  const putJson = await putRes.json();
  const newSha = putJson?.content?.sha || currentSha;
  return { status: 'ok', sha: newSha };
}
