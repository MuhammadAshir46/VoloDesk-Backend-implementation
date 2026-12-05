/**
 * @file tests/unit/tasks/requireProjectContributor.test.ts
 * @description Pure unit tests for `requireProjectContributor` middleware (Chunk 4D).
 *
 * Uses plain object fixtures and a manual closure for `next` — no mocks, no DB, no HTTP.
 */

import { describe, it, expect } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { requireProjectContributor } from "../../../src/core/middleware/requireProjectContributor.js";

interface MockUser {
  id: string;
  email: string;
  globalRole: string;
}

interface MockProjectContext {
  projectId: string;
  projectRole: "Manager" | "Contributor" | "Viewer";
  teamId: string;
}

interface MockReqOverrides {
  user?: MockUser;
  projectContext?: MockProjectContext;
}

function makeReq(overrides: MockReqOverrides = {}): Request {
  return {
    user: overrides.user,
    projectContext: overrides.projectContext,
  } as unknown as Request;
}

function makeRes(): Response {
  return {} as Response;
}

interface NextCall {
  called: boolean;
  arg: unknown;
}

function makeNext(): { next: NextFunction; capture: () => NextCall } {
  let called = false;
  let arg: unknown = undefined;
  const next: NextFunction = (err?: unknown) => {
    called = true;
    arg = err;
  };
  return { next, capture: () => ({ called, arg }) };
}

const BASE_USER: MockUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "member@example.com",
  globalRole: "Team Member",
};

const BASE_PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const BASE_TEAM_ID = "33333333-3333-4333-8333-333333333333";

describe("requireProjectContributor", () => {
  it("forwards 401 UNAUTHORIZED when req.user is missing", async () => {
    const req = makeReq();
    const { next, capture } = makeNext();

    await requireProjectContributor(req, makeRes(), next);

    const result = capture();
    expect(result.called).toBe(true);
    expect(result.arg).toBeDefined();
    const err = result.arg as { statusCode: number; code: string };
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe("UNAUTHORIZED");
  });

  it("forwards 500 INTERNAL_SERVER_ERROR when req.projectContext is missing", async () => {
    const req = makeReq({ user: BASE_USER });
    const { next, capture } = makeNext();

    await requireProjectContributor(req, makeRes(), next);

    const result = capture();
    expect(result.called).toBe(true);
    expect(result.arg).toBeDefined();
    const err = result.arg as { statusCode: number; code: string };
    expect(err.statusCode).toBe(500);
    expect(err.code).toBe("INTERNAL_SERVER_ERROR");
  });

  it("forwards 403 AUTHZ_FORBIDDEN when projectRole is Viewer", async () => {
    const req = makeReq({
      user: { ...BASE_USER, globalRole: "Viewer" },
      projectContext: {
        projectId: BASE_PROJECT_ID,
        projectRole: "Viewer",
        teamId: BASE_TEAM_ID,
      },
    });
    const { next, capture } = makeNext();

    await requireProjectContributor(req, makeRes(), next);

    const result = capture();
    expect(result.called).toBe(true);
    expect(result.arg).toBeDefined();
    const err = result.arg as { statusCode: number; code: string };
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe("AUTHZ_FORBIDDEN");
  });

  it("calls next without error when projectRole is Contributor", async () => {
    const req = makeReq({
      user: BASE_USER,
      projectContext: {
        projectId: BASE_PROJECT_ID,
        projectRole: "Contributor",
        teamId: BASE_TEAM_ID,
      },
    });
    const { next, capture } = makeNext();

    await requireProjectContributor(req, makeRes(), next);

    const result = capture();
    expect(result.called).toBe(true);
    expect(result.arg).toBeUndefined();
  });

  it("calls next without error when projectRole is Manager", async () => {
    const req = makeReq({
      user: { ...BASE_USER, globalRole: "Project Manager" },
      projectContext: {
        projectId: BASE_PROJECT_ID,
        projectRole: "Manager",
        teamId: BASE_TEAM_ID,
      },
    });
    const { next, capture } = makeNext();

    await requireProjectContributor(req, makeRes(), next);

    const result = capture();
    expect(result.called).toBe(true);
    expect(result.arg).toBeUndefined();
  });

  it("calls next without error for Administrator bypass (projectContext.projectRole = Manager)", async () => {
    const req = makeReq({
      user: { ...BASE_USER, globalRole: "Administrator" },
      projectContext: {
        projectId: BASE_PROJECT_ID,
        projectRole: "Manager",
        teamId: BASE_TEAM_ID,
      },
    });
    const { next, capture } = makeNext();

    await requireProjectContributor(req, makeRes(), next);

    const result = capture();
    expect(result.called).toBe(true);
    expect(result.arg).toBeUndefined();
  });
});
