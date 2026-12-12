import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApiServer } from '../../apps/api/src/app.js';
import { buildApiErrorResponse } from '../../apps/api/src/errorResponse.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';

describe('Noteloo Fastify API & Persistence', () => {
  const localDbPath = join(tmpdir(), `noteloo-test-${Date.now()}.json`);
  let serverPromise: ReturnType<typeof buildApiServer>;

  beforeAll(async () => {
    serverPromise = buildApiServer({ localDbPath });
  });

  afterAll(async () => {
    const { app } = await serverPromise;
    await app.close();
    try {
      rmSync(localDbPath, { force: true });
    } catch {
      // ignore
    }
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const { app } = await serverPromise;
    const res = await app.inject({ method: 'GET', url: '/api/projects' });
    expect(res.statusCode).toBe(401);
  });

  it('authenticates via dev-login, creates/duplicates/updates/deletes projects, and saves settings', async () => {
    const { app } = await serverPromise;

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      payload: { email: 'pianist@noteloo.com', displayName: 'Test Pianist' },
    });
    expect(loginRes.statusCode).toBe(200);
    const { token } = loginRes.json() as { token: string };
    expect(token).toBeTruthy();

    const authHeaders = { authorization: `Bearer ${token}` };

    // Create project
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: authHeaders,
      payload: { title: 'Moonlight Test Project', duration: 42 },
    });
    expect(createRes.statusCode).toBe(201);
    const created = (createRes.json() as { project: { id: string; title: string } }).project;
    expect(created.title).toBe('Moonlight Test Project');

    // List projects
    const listRes = await app.inject({ method: 'GET', url: '/api/projects', headers: authHeaders });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json() as { projects: unknown[] }).projects).toHaveLength(1);

    // Rename project
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${created.id}`,
      headers: authHeaders,
      payload: { title: 'Moonlight Renamed' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect((patchRes.json() as { project: { title: string } }).project.title).toBe(
      'Moonlight Renamed',
    );

    // Duplicate project
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${created.id}/duplicate`,
      headers: authHeaders,
    });
    expect(dupRes.statusCode).toBe(201);
    const duplicated = (dupRes.json() as { project: { id: string; title: string } }).project;
    expect(duplicated.title).toContain('(Copy)');

    // Update user settings
    const settingsRes = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: authHeaders,
      payload: { defaultResolution: '1080p', midiLatencyOffsetMs: -12 },
    });
    expect(settingsRes.statusCode).toBe(200);
    expect(
      (settingsRes.json() as { settings: { midiLatencyOffsetMs: number } }).settings
        .midiLatencyOffsetMs,
    ).toBe(-12);

    // Delete project
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${created.id}`,
      headers: authHeaders,
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('supports bulk deleting selected projects and deleting all projects for the authenticated user', async () => {
    const { app } = await serverPromise;

    const user1Login = await app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      payload: { email: 'bulk1@noteloo.com', displayName: 'Bulk One' },
    });
    const user2Login = await app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      payload: { email: 'bulk2@noteloo.com', displayName: 'Bulk Two' },
    });
    const user1Headers = { authorization: `Bearer ${(user1Login.json() as { token: string }).token}` };
    const user2Headers = { authorization: `Bearer ${(user2Login.json() as { token: string }).token}` };

    const createFor = async (headers: Record<string, string>, title: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers,
        payload: { title, duration: 15 },
      });
      expect(res.statusCode).toBe(201);
      return (res.json() as { project: { id: string } }).project.id;
    };

    const p1 = await createFor(user1Headers, 'Project 1');
    const p2 = await createFor(user1Headers, 'Project 2');
    const p3 = await createFor(user1Headers, 'Project 3');
    const otherUserProject = await createFor(user2Headers, 'Other User Project');

    // Invalid payload rejected
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/projects/bulk-delete',
      headers: user1Headers,
      payload: { ids: [] },
    });
    expect(badRes.statusCode).toBe(400);

    // Delete subset + ignore other user's ID
    const bulkIdsRes = await app.inject({
      method: 'POST',
      url: '/api/projects/bulk-delete',
      headers: user1Headers,
      payload: { ids: [p1, p2, otherUserProject] },
    });
    expect(bulkIdsRes.statusCode).toBe(200);
    expect((bulkIdsRes.json() as { deletedCount: number }).deletedCount).toBe(2);

    const user1Remaining = await app.inject({
      method: 'GET',
      url: '/api/projects',
      headers: user1Headers,
    });
    expect((user1Remaining.json() as { projects: Array<{ id: string }> }).projects.map((p) => p.id)).toEqual([p3]);

    // Delete all remaining projects for user1
    const bulkAllRes = await app.inject({
      method: 'POST',
      url: '/api/projects/bulk-delete',
      headers: user1Headers,
      payload: { all: true },
    });
    expect(bulkAllRes.statusCode).toBe(200);
    expect((bulkAllRes.json() as { deletedCount: number }).deletedCount).toBe(1);

    const user1AfterAll = await app.inject({
      method: 'GET',
      url: '/api/projects',
      headers: user1Headers,
    });
    expect((user1AfterAll.json() as { projects: unknown[] }).projects).toHaveLength(0);

    // User2's project remains untouched
    const user2List = await app.inject({
      method: 'GET',
      url: '/api/projects',
      headers: user2Headers,
    });
    expect((user2List.json() as { projects: Array<{ id: string }> }).projects.map((p) => p.id)).toEqual([
      otherUserProject,
    ]);
  });

  it('enforces Clerk mode via @clerk/fastify when clerkSecretKey and clerkPublishableKey are configured', async () => {
    const clerkDbPath = join(tmpdir(), `noteloo-clerk-test-${Date.now()}.json`);
    const { app: clerkApp } = await buildApiServer({
      localDbPath: clerkDbPath,
      clerkSecretKey: ['sk', 'test', '0000000000000000000000000000000000'].join('_'),
      clerkPublishableKey: 'pk_test_Y2xlcmsuZXhhbXBsZS5jb20k',
    });

    try {
      const healthRes = await clerkApp.inject({ method: 'GET', url: '/api/health' });
      expect(healthRes.statusCode).toBe(200);
      expect((healthRes.json() as { authMode: string }).authMode).toBe('clerk');

      const devLoginRes = await clerkApp.inject({
        method: 'POST',
        url: '/api/auth/dev-login',
        payload: { email: 'pianist@noteloo.com' },
      });
      expect(devLoginRes.statusCode).toBe(403);

      const unauthRes = await clerkApp.inject({ method: 'GET', url: '/api/projects' });
      expect(unauthRes.statusCode).toBe(401);

      const badBearerRes = await clerkApp.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: 'Bearer invalid.jwt.token' },
      });
      expect(badBearerRes.statusCode).toBe(401);
    } finally {
      await clerkApp.close();
      try {
        rmSync(clerkDbPath, { force: true });
      } catch {
        // ignore
      }
    }
  });

  it('enforces Clerk mode gracefully even if clerkPublishableKey is omitted on the API', async () => {
    const clerkDbPath = join(tmpdir(), `noteloo-clerk-fallback-test-${Date.now()}.json`);
    const { app: clerkApp } = await buildApiServer({
      localDbPath: clerkDbPath,
      clerkSecretKey: ['sk', 'test', '0000000000000000000000000000000000'].join('_'),
    });

    try {
      const healthRes = await clerkApp.inject({ method: 'GET', url: '/api/health' });
      expect(healthRes.statusCode).toBe(200);
      expect((healthRes.json() as { authMode: string }).authMode).toBe('clerk');

      const unauthRes = await clerkApp.inject({ method: 'GET', url: '/api/projects' });
      expect(unauthRes.statusCode).toBe(401);
    } finally {
      await clerkApp.close();
      try {
        rmSync(clerkDbPath, { force: true });
      } catch {
        // ignore
      }
    }
  });

  it('returns detailed database error diagnostics instead of generic internal server error', async () => {
    const { app: badDbApp } = await buildApiServer({
      databaseUrl: 'postgres://user:password@nonexistent-noteloo-db.invalid:5432/noteloo',
    });

    try {
      const loginRes = await badDbApp.inject({
        method: 'POST',
        url: '/api/auth/dev-login',
        payload: { email: 'pianist@noteloo.com', displayName: 'Test Pianist' },
      });
      expect(loginRes.statusCode).toBe(500);
      const body = loginRes.json() as {
        error: string;
        detail?: string;
        code?: string;
        subsystem: string;
        hint?: string;
        path: string;
        method: string;
      };
      expect(body.subsystem).toBe('database');
      expect(body.error).not.toBe('Internal server error');
      expect(body.error).toContain('Database error');
      expect(body.hint).toContain('DATABASE_URL');
      expect(body.path).toBe('/api/auth/dev-login');
      expect(body.method).toBe('POST');
    } finally {
      await badDbApp.close();
    }
  });

  it('classifies storage upload failures with actionable R2 hint', () => {
    const err = Object.assign(new Error('The specified bucket does not exist'), {
      name: 'NoSuchBucket',
      Code: 'NoSuchBucket',
    });
    const res = buildApiErrorResponse(err, {
      method: 'POST',
      path: '/api/assets/upload',
      persistenceMode: 'local',
      storageProvider: 'r2',
      authMode: 'clerk',
    });
    expect(res.status).toBe(500);
    expect(res.body.subsystem).toBe('storage');
    expect(res.body.code).toBe('NoSuchBucket');
    expect(res.body.error).toContain('The specified bucket does not exist');
    expect(res.body.hint).toContain('R2_ACCOUNT_ID');
  });
});
