import { describe, it, expect } from 'vitest';
import { setup, addEmployee, allocate } from '../helpers';
import { CHANNELS, CHANNEL_NAMES, type CallContext } from '../../electron/channels';
import { DomainError } from '../../src/domain/errors';
import { NOW } from '../helpers';

/** Exercises the renderer-facing channel table with real services. Authorization is enforced inside the services. */
function ctxFor(env: ReturnType<typeof setup>, actor: CallContext['actor']): CallContext {
  return {
    app: env.app,
    actor,
    sessionToken: 'test-token',
    saveFile: async () => null,
    pickDirectory: async () => null,
    pickFile: async () => null,
    exportFontDir: '',
    dataDir: '',
    backupDir: '',
  };
}

async function call(c: CallContext, channel: string, ...args: unknown[]) {
  const handler = CHANNELS[channel];
  if (!handler) throw new Error(`no channel ${channel}`);
  return handler(c, args);
}

describe('IPC channel table', () => {
  it('only exposes named operations, none of which are raw database access', () => {
    expect(CHANNEL_NAMES.length).toBeGreaterThan(50);
    for (const name of CHANNEL_NAMES) {
      expect(name).toMatch(/^[a-zA-Z]+\.[a-zA-Z]+$/);
      expect(name.toLowerCase()).not.toMatch(/sql|exec|query\.raw|eval/);
    }
    expect(CHANNELS['sql']).toBeUndefined();
  });

  it('HR can read the employee list and run reports through channels', async () => {
    const env = setup();
    addEmployee(env, { first: 'Ivy' });
    const c = ctxFor(env, env.hr);
    const list = (await call(c, 'list.run', { entity: 'employee', pageSize: 20, filters: [] })) as { total: number };
    expect(list.total).toBe(1);
    const report = (await call(c, 'reports.run', { report: 'headcount' })) as { rows: unknown[] };
    expect(Array.isArray(report.rows)).toBe(true);
    const masters = (await call(c, 'org.listMasters')) as { departments: unknown[] };
    expect(masters.departments.length).toBeGreaterThan(0);
  });

  it('an employee without HR rights cannot create employees, read others ledgers, run HR reports, or back up; their list is scoped', async () => {
    const env = setup();
    const target = addEmployee(env, { first: 'Target', withLogin: true });
    const other = addEmployee(env, { first: 'Other', withLogin: true });
    allocate(env, target.id, env.annualId, 5);
    const c = ctxFor(env, other.actor!);
    await expect(call(c, 'people.createEmployee', { firstName: 'X', lastName: 'Y', dateOfJoining: '2027-01-01' })).rejects.toBeInstanceOf(DomainError);
    await expect(call(c, 'leave.balanceSummary', target.id)).rejects.toBeInstanceOf(DomainError);
    await expect(call(c, 'reports.run', { report: 'headcount' })).rejects.toBeInstanceOf(DomainError);
    await expect(call(c, 'system.backup')).rejects.toBeInstanceOf(DomainError);
    const scoped = (await call(c, 'list.run', { entity: 'employee', filters: [] })) as { total: number };
    expect(scoped.total).toBe(1); // only their own record, never the target
  });

  it('the employee list is scoped: an employee sees only themselves', async () => {
    const env = setup();
    const me = addEmployee(env, { first: 'Solo', withLogin: true });
    addEmployee(env, { first: 'Colleague' });
    const c = ctxFor(env, me.actor!);
    const list = (await call(c, 'list.run', { entity: 'employee', filters: [] })) as { total: number; rows: { id: string }[] };
    expect(list.total).toBe(1);
    expect(list.rows[0]!.id).toBe(me.id);
  });

  it('the dashboard and self-service leave balance work for an employee; NOW is the fixed test clock', async () => {
    const env = setup();
    const me = addEmployee(env, { first: 'Self', withLogin: true });
    allocate(env, me.id, env.annualId, 4);
    const c = ctxFor(env, me.actor!);
    const bal = (await call(c, 'leave.balanceSummary', me.id)) as { leaveType: string; balance: number }[];
    expect(bal.find((b) => b.leaveType === 'Annual')!.balance).toBe(4);
    expect(env.app.ctx.now().toISOString()).toBe(NOW.toISOString());
  });
});
