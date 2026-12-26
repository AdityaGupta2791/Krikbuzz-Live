import type { PoolClient } from "pg";

const BEGIN_TRANSACTION_SQL = "BEGIN; SET LOCAL idle_in_transaction_session_timeout = 15000";

export async function beginTransaction(client: PoolClient): Promise<void> {
  await client.query(BEGIN_TRANSACTION_SQL);
}
