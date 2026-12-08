import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { pool } from '../db.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const hash = (value) => createHash('sha256').update(value).digest('hex');

export class ConfirmationServiceError extends Error {
  constructor(message, statusCode = 400, code = 'CONFIRMATION_ERROR') {
    super(message);
    this.name = 'ConfirmationServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function verifySuperAdminPassword(user, password, passwordErrorCode) {
  if (user?.role !== 'super_admin') {
    throw new ConfirmationServiceError('Operazione consentita esclusivamente a super_admin.', 403, 'SUPER_ADMIN_REQUIRED');
  }
  const { rows: [stored] } = await pool.query('select password_hash from users where id=$1 and active', [user.id]);
  const valid = stored?.password_hash && await bcrypt.compare(String(password || ''), stored.password_hash);
  if (!valid) throw new ConfirmationServiceError('Password amministratore non valida.', 401, passwordErrorCode);
}

export async function createOneTimeChallenge(user, {
  operation,
  targetType,
  targetId,
  password,
  passwordErrorCode,
}) {
  await verifySuperAdminPassword(user, password, passwordErrorCode);
  const value = randomBytes(24).toString('base64url');
  const correlationId = randomUUID();
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
  await pool.query(
    `insert into devops_operation_challenges
      (user_id,operation,target_type,target_id,challenge_hash,expires_at,correlation_id)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [user.id, operation, targetType, targetId, hash(value), expiresAt, correlationId],
  );
  return { challenge: value, expiresAt: expiresAt.toISOString(), targetId, operation };
}

export async function consumeOneTimeChallenge(user, {
  operation,
  targetId,
  challenge,
  errorCode,
}) {
  if (user?.role !== 'super_admin') {
    throw new ConfirmationServiceError('Operazione consentita esclusivamente a super_admin.', 403, 'SUPER_ADMIN_REQUIRED');
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [row] } = await client.query(
      `select * from devops_operation_challenges
       where operation=$1 and user_id=$2 and target_id=$3 and challenge_hash=$4
         and used_at is null and expires_at>now()
       for update`,
      [operation, user.id, targetId, hash(String(challenge || ''))],
    );
    if (!row) throw new ConfirmationServiceError('Challenge non valido, scaduto o già utilizzato.', 403, errorCode);
    await client.query('update devops_operation_challenges set used_at=now() where id=$1', [row.id]);
    await client.query('commit');
    return row;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
