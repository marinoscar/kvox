// =============================================================================
// Real-Postgres test: the database is the single-active-update arbiter
// (#840; platform issue #1231)
// =============================================================================
//
// `software_update_runs_active_uniq_idx` is a PARTIAL UNIQUE index on the
// constant expression `(true)`, restricted to the active statuses. It exists
// only in migration SQL (`platform:0044_add_software_update_runs`, installed as `*_add_software_update_runs`), so nothing in the
// Prisma schema proves it is applied. Run by `npm run test:db`, after
// `prisma:migrate`.
// =============================================================================

import { PrismaClient } from '@prisma/client';

import { createDbClient, resolveDbSuite } from '../jobs/db-test-support';

const { describeWithDb } = resolveDbSuite('software-update-active-index.db.spec');

const INDEX_NAME = 'software_update_runs_active_uniq_idx';

describeWithDb('The single-active-update index (real Postgres)', () => {
  let a: PrismaClient;
  let b: PrismaClient;

  /** Every row this suite creates carries the marker in `credentialKind`. */
  const MARKER = `test.software-update-index.${process.pid}`;
  const row = (status: string) => ({ status, credentialKind: MARKER });

  const cleanup = async (): Promise<void> => {
    await a?.softwareUpdateRun.deleteMany({ where: { credentialKind: MARKER } });
  };

  beforeAll(async () => {
    a = createDbClient();
    b = createDbClient();
    await Promise.all([a.$connect(), b.$connect()]);
  });

  afterEach(cleanup);

  afterAll(async () => {
    await cleanup();
    await Promise.all([a?.$disconnect(), b?.$disconnect()]);
  });

  it('is applied as a UNIQUE partial expression index over the active statuses', async () => {
    const rows = await a.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes
      WHERE tablename = 'software_update_runs' AND indexname = ${INDEX_NAME}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0].indexdef).toContain('UNIQUE INDEX');
    expect(rows[0].indexdef).toContain('true');
    for (const status of ['queued', 'backing_up', 'handed_off', 'running']) {
      expect(rows[0].indexdef).toContain(status);
    }
  });

  it.each([
    ['queued', 'running'],
    ['backing_up', 'queued'],
    ['handed_off', 'handed_off'],
    ['running', 'backing_up'],
  ])('refuses a %s run while a %s run is active (across statuses)', async (first, second) => {
    await a.softwareUpdateRun.create({ data: row(first) });
    await expect(b.softwareUpdateRun.create({ data: row(second) })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('does not let a finished run block a new active one, nor limit finished runs', async () => {
    await a.softwareUpdateRun.create({ data: row('succeeded') });
    await a.softwareUpdateRun.create({ data: row('failed') });
    await a.softwareUpdateRun.create({ data: row('queued') });
    await expect(b.softwareUpdateRun.create({ data: row('running') })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('frees the slot once the active run finishes', async () => {
    const active = await a.softwareUpdateRun.create({ data: row('running') });
    await a.softwareUpdateRun.update({ where: { id: active.id }, data: { status: 'succeeded' } });
    await expect(b.softwareUpdateRun.create({ data: row('queued') })).resolves.toMatchObject({ status: 'queued' });
  });

  it('lets exactly one of two concurrent active inserts succeed', async () => {
    for (let round = 0; round < 5; round += 1) {
      const results = await Promise.allSettled([
        a.softwareUpdateRun.create({ data: row('queued') }),
        b.softwareUpdateRun.create({ data: row('queued') }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({ code: 'P2002' });
      await cleanup();
    }
  });
});
