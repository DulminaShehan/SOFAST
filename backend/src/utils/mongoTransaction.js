import mongoose from 'mongoose';

let transactionsSupportedCache = null;

/**
 * Checks whether an error indicates that the connected MongoDB deployment
 * does not support multi-document transactions (e.g., standalone mongod).
 */
export function isTransactionUnsupportedError(err) {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    err.code === 20 ||
    err.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    msg.includes('does not support transactions') ||
    msg.includes('replica set')
  );
}

/**
 * Safely builds a Mongoose/MongoDB options object, attaching `session` only when active.
 */
export function sessionOpts(session, extra = {}) {
  return session ? { ...extra, session } : { ...extra };
}

/**
 * Executes `work(session)` inside a MongoDB transaction when supported (replica set / mongos).
 * If connected to a standalone MongoDB server, gracefully falls back to `work(null)`
 * without transactions and caches the server capability to avoid repeated failed attempts.
 */
export async function runWithOptionalTransaction(work) {
  if (transactionsSupportedCache === false) {
    return await work(null);
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    transactionsSupportedCache = true;
    return result;
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      transactionsSupportedCache = false;
      return await work(null);
    }
    throw err;
  } finally {
    if (session) {
      try {
        await session.endSession();
      } catch {
        // ignore cleanup error
      }
    }
  }
}
