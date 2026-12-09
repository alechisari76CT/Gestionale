export const APPLICATION_UPLOAD_HEARTBEAT_MS = 10_000;
export const APPLICATION_UPLOAD_STEP = 'application_upload';

export async function touchApplicationUploadHeartbeat(jobId, db) {
  const result = await db.query(
    `update devops_jobs
     set current_step=$2,updated_at=now()
     where id=$1
       and type='sync_application_pc_to_server'
       and status in ('running','rolling_back')
     returning id`,
    [jobId, APPLICATION_UPLOAD_STEP],
  );
  return result.rowCount ?? result.rows.length;
}

export function startApplicationUploadHeartbeat(jobId, {
  db,
  intervalMs = APPLICATION_UPLOAD_HEARTBEAT_MS,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  onError = console.error,
} = {}) {
  let stopped = false;
  let timer = null;
  let inFlight = Promise.resolve();

  const schedule = () => {
    timer = setTimeoutFn(async () => {
      inFlight = touchApplicationUploadHeartbeat(jobId, db).catch((error) => {
        onError('Application upload heartbeat failed.', {
          jobId,
          error: error.message,
        });
      });
      await inFlight;
      if (!stopped) schedule();
    }, intervalMs);
  };

  schedule();

  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      if (timer !== null) clearTimeoutFn(timer);
      await inFlight;
    },
  };
}

export async function withApplicationUploadHeartbeat(jobId, operation, options = {}) {
  const heartbeat = startApplicationUploadHeartbeat(jobId, options);
  try {
    return await operation();
  } finally {
    await heartbeat.stop();
  }
}
