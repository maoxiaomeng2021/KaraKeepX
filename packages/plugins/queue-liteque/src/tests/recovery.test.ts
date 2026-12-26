import { buildDBClient, migrateDB } from "liteque";
import { describe, expect, it } from "vitest";

import { recoverInterruptedLitequeJobs } from "../index";

describe("Liteque startup recovery", () => {
  it("requeues interrupted jobs immediately and refunds the interrupted attempt", () => {
    const db = buildDBClient(":memory:");
    migrateDB(db);
    const now = 1_700_000_000_000;
    const insert = db.$client.prepare(
      `INSERT INTO tasks
        (queue, payload, createdAt, status, expireAt, allocationId, numRunsLeft, maxNumRuns)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run(
      "enrichment_queue",
      "{}",
      1_700_000_000,
      "running",
      1_700_000_600,
      "allocation-1",
      3,
      4,
    );
    insert.run(
      "enrichment_queue",
      "{}",
      1_700_000_001,
      "pending",
      null,
      "allocation-2",
      2,
      4,
    );

    const recovered = recoverInterruptedLitequeJobs(db, now);

    expect(recovered).toBe(1);
    const rows = db.$client
      .prepare(
        "SELECT status, expireAt, availableAt, numRunsLeft, maxNumRuns FROM tasks ORDER BY id",
      )
      .all();
    expect(rows).toEqual([
      {
        status: "pending",
        expireAt: null,
        availableAt: now,
        numRunsLeft: 4,
        maxNumRuns: 4,
      },
      {
        status: "pending",
        expireAt: null,
        availableAt: null,
        numRunsLeft: 2,
        maxNumRuns: 4,
      },
    ]);
  });
});
