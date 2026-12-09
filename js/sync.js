const endpoint = new URL('../api/sync', import.meta.url);
function requestOptions() {
  return {cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(12000)};
}

export async function getSharedCopy(revision) {
  const response = await fetch(endpoint, {
    ...requestOptions(),
    headers: revision ? {'If-None-Match': revision} : {},
  });
  if (response.headers.get('X-Ordinator-Sync') !== '1') return null;
  if (response.status === 401) throw new Error('Войди в тот же аккаунт ChatGPT в этом браузере.');
  if (![200, 204, 404].includes(response.status)) throw new Error('Общая копия временно недоступна.');
  return {
    account: response.headers.get('X-Ordinator-Account'),
    revision: response.headers.get('ETag'),
    snapshot: response.status === 200 ? await response.text() : null,
  };
}

export async function putSharedCopy(remote, snapshot) {
  const response = await fetch(endpoint, {
    ...requestOptions(),
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Ordinator-Account': remote.account,
      ...(remote.revision ? {'If-Match': remote.revision} : {'If-None-Match': '*'}),
    },
    body: snapshot,
  });
  if ([409, 412].includes(response.status)) return null;
  if (response.status === 413) throw new Error('Записи занимают больше 5 МБ. Скачай резервную копию JSON.');
  const revision = response.headers.get('ETag');
  if (response.status !== 204 || !revision) throw new Error('Сейчас не удалось сохранить общую копию.');
  return revision;
}

export function syncAction(local, remote) {
  if (local.meta.account && local.meta.account !== remote.account) return 'account';
  if (!remote.revision) return local.meta.account ? 'conflict' : 'offer';
  if (local.snapshot === remote.snapshot) return 'accept';
  if (local.meta.revision === remote.revision) return local.meta.dirty ? 'push' : 'ready';
  if (local.meta.account ? local.meta.dirty : local.hasData) return 'conflict';
  return 'pull';
}
