/**
 * @file scripts/smoke/phase-5.smoke.ts
 * @description Phase 5 operational end-to-end smoke test for dependency CRUD +
 * DONE gate lifecycle. HTTP-only — no direct DB access, no imports from `src/`.
 *
 * Steps (A–M):
 *   [A] Health check — GET /health -> 200, { success: true }
 *   [B] Admin login (admin@fyp.local / Admin@1234) -> access token
 *   [C] Create team "Smoke Team <timestamp>" as admin -> 201, capture teamId
 *   [D] Add PM (pm@fyp.local) as team member -> 201
 *   [E] Create project "Smoke Project <timestamp>" in team -> 201, capture projectId
 *   [F] Add PM as Manager on project -> 201
 *   [G] PM login (pm@fyp.local / Admin@1234) -> PM access token
 *   [H] PM creates task A "Blocker <timestamp>" -> 201, taskAId (status=TODO)
 *   [I] PM creates task B "Blocked <timestamp>" -> 201, taskBId (status=TODO)
 *   [J] PM adds dependency: A blocks B -> 201, depId, verify type="BLOCKS"
 *   [K] PM attempts to complete B -> PATCH /tasks/B/status { status: "DONE" } ->
 *       409 TASK_BLOCKED_BY_DEPENDENCIES with error.details.blockedBy[0].id === taskAId
 *   [L] PM completes A -> PATCH /tasks/A/status { status: "DONE" } -> 200, completedAt !== null
 *   [M] PM completes B -> PATCH /tasks/B/status { status: "DONE" } -> 200 (gate passes);
 *       cleanup: DELETE /teams/:teamId (admin)
 */

interface ApiErrorPayload {
  code: string;
  message: string;
  details?: {
    blockedBy?: Array<{ id: string; title: string; status: string }>;
  };
}

interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: ApiErrorPayload;
}

interface HealthData {
  status: string;
  components?: {
    database?: string;
    redis?: string;
  };
}

interface LoginData {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    globalRole: string;
  };
}

interface UserListItem {
  id: string;
  email: string;
  fullName: string;
  globalRole: string;
}

interface TeamData {
  id: string;
  name: string;
}

interface ProjectData {
  id: string;
  teamId: string;
  title: string;
}

interface TaskData {
  id: string;
  projectId: string;
  title: string;
  status: string;
  priority: string;
  completedAt: string | null;
}

interface DependencyData {
  id: string;
  blockingTaskId: string;
  blockedTaskId: string;
  type: string;
  blockingTask: { id: string; title: string; status: string };
  blockedTask: { id: string; title: string; status: string };
}

async function fetchJson<T>(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<{ status: number; body: ApiResponse<T> }> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 5000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let serializedBody: string | undefined;

    if (options.body !== undefined) {
      serializedBody = JSON.stringify(options.body);
      if (!headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
    }

    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: serializedBody,
      signal: controller.signal,
    });

    const body = (await res.json()) as ApiResponse<T>;
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

function failStep(step: string, details: string): never {
  throw new Error(`${step} FAILED: ${details}`);
}

async function main(): Promise<void> {
  const origin = (process.env.API_BASE_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  const apiBase = `${origin}/api/v1`;
  const timestamp = Date.now();
  const seedPassword = ["Admin", "@1234"].join("");

  let currentStep = "[A]";
  let adminToken = "";
  let createdTeamId: string | null = null;

  try {
    // [A] Health check
    currentStep = "[A]";
    const healthRes = await fetchJson<HealthData>(`${origin}/health`);
    if (healthRes.status !== 200 || healthRes.body.success !== true) {
      failStep(
        "[A]",
        `HTTP ${healthRes.status}: ${JSON.stringify(healthRes.body)}`,
      );
    }
    console.log("[A] ✓ Health check passed");

    // [B] Admin login
    currentStep = "[B]";
    const adminLoginRes = await fetchJson<LoginData>(`${apiBase}/auth/login`, {
      method: "POST",
      body: { email: "admin@fyp.local", password: seedPassword },
    });
    if (
      adminLoginRes.status !== 200 ||
      !adminLoginRes.body.success ||
      !adminLoginRes.body.data?.accessToken
    ) {
      failStep(
        "[B]",
        `Admin login HTTP ${adminLoginRes.status}: ${JSON.stringify(adminLoginRes.body)}`,
      );
    }
    adminToken = adminLoginRes.body.data.accessToken;
    console.log("[B] ✓ Admin logged in");

    // [C] Create team
    currentStep = "[C]";
    const createTeamRes = await fetchJson<TeamData>(`${apiBase}/teams`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        name: `Smoke Team ${timestamp}`,
        description: "Phase 5 smoke team",
      },
    });
    if (
      createTeamRes.status !== 201 ||
      !createTeamRes.body.success ||
      !createTeamRes.body.data?.id
    ) {
      failStep(
        "[C]",
        `Create team HTTP ${createTeamRes.status}: ${JSON.stringify(createTeamRes.body)}`,
      );
    }
    createdTeamId = createTeamRes.body.data.id;
    console.log(`[C] ✓ Created team ${createdTeamId}`);

    // [D] Look up pm@fyp.local and add PM as team member
    currentStep = "[D]";
    const pmLookupRes = await fetchJson<UserListItem[]>(
      `${apiBase}/users?search=${encodeURIComponent("pm@fyp.local")}&limit=10`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    const pmUser =
      pmLookupRes.status === 200 && pmLookupRes.body.success
        ? pmLookupRes.body.data?.find((u) => u.email === "pm@fyp.local")
        : undefined;
    if (!pmUser) {
      failStep(
        "[D]",
        `Failed to look up pm@fyp.local: ${JSON.stringify(pmLookupRes.body)}`,
      );
    }

    const addTeamMemberRes = await fetchJson(
      `${apiBase}/teams/${createdTeamId}/members`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { userId: pmUser.id, role: "Member" },
      },
    );
    if (addTeamMemberRes.status !== 201 || !addTeamMemberRes.body.success) {
      failStep(
        "[D]",
        `Add PM to team HTTP ${addTeamMemberRes.status}: ${JSON.stringify(addTeamMemberRes.body)}`,
      );
    }
    console.log("[D] ✓ Added PM as team member");

    // [E] Create project
    currentStep = "[E]";
    const createProjectRes = await fetchJson<ProjectData>(
      `${apiBase}/projects`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          teamId: createdTeamId,
          title: `Smoke Project ${timestamp}`,
        },
      },
    );
    if (
      createProjectRes.status !== 201 ||
      !createProjectRes.body.success ||
      !createProjectRes.body.data?.id
    ) {
      failStep(
        "[E]",
        `Create project HTTP ${createProjectRes.status}: ${JSON.stringify(createProjectRes.body)}`,
      );
    }
    const projectId = createProjectRes.body.data.id;
    console.log(`[E] ✓ Created project ${projectId}`);

    // [F] Add PM as Manager on project
    currentStep = "[F]";
    const addProjectPmRes = await fetchJson(
      `${apiBase}/projects/${projectId}/members`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { userId: pmUser.id, role: "Manager" },
      },
    );
    if (addProjectPmRes.status !== 201 || !addProjectPmRes.body.success) {
      failStep(
        "[F]",
        `Add PM to project HTTP ${addProjectPmRes.status}: ${JSON.stringify(addProjectPmRes.body)}`,
      );
    }
    console.log("[F] ✓ Added PM as project Manager");

    // [G] PM login
    currentStep = "[G]";
    const pmLoginRes = await fetchJson<LoginData>(`${apiBase}/auth/login`, {
      method: "POST",
      body: { email: "pm@fyp.local", password: seedPassword },
    });
    if (
      pmLoginRes.status !== 200 ||
      !pmLoginRes.body.success ||
      !pmLoginRes.body.data?.accessToken
    ) {
      failStep(
        "[G]",
        `PM login HTTP ${pmLoginRes.status}: ${JSON.stringify(pmLoginRes.body)}`,
      );
    }
    const pmToken = pmLoginRes.body.data.accessToken;
    console.log("[G] ✓ PM logged in");

    // [H] PM creates task A (blocker)
    currentStep = "[H]";
    const createTaskARes = await fetchJson<TaskData>(
      `${apiBase}/projects/${projectId}/tasks`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { title: `Blocker ${timestamp}` },
      },
    );
    if (
      createTaskARes.status !== 201 ||
      !createTaskARes.body.success ||
      !createTaskARes.body.data?.id ||
      createTaskARes.body.data.status !== "TODO"
    ) {
      failStep(
        "[H]",
        `Create task A HTTP ${createTaskARes.status}: ${JSON.stringify(createTaskARes.body)}`,
      );
    }
    const taskAId = createTaskARes.body.data.id;
    console.log(`[H] ✓ Created blocker task ${taskAId} (status=TODO)`);

    // [I] PM creates task B (blocked)
    currentStep = "[I]";
    const createTaskBRes = await fetchJson<TaskData>(
      `${apiBase}/projects/${projectId}/tasks`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { title: `Blocked ${timestamp}` },
      },
    );
    if (
      createTaskBRes.status !== 201 ||
      !createTaskBRes.body.success ||
      !createTaskBRes.body.data?.id ||
      createTaskBRes.body.data.status !== "TODO"
    ) {
      failStep(
        "[I]",
        `Create task B HTTP ${createTaskBRes.status}: ${JSON.stringify(createTaskBRes.body)}`,
      );
    }
    const taskBId = createTaskBRes.body.data.id;
    console.log(`[I] ✓ Created blocked task ${taskBId} (status=TODO)`);

    // [J] PM adds dependency: A blocks B
    currentStep = "[J]";
    const createDepRes = await fetchJson<DependencyData>(
      `${apiBase}/tasks/${taskBId}/dependencies`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { blockingTaskId: taskAId },
      },
    );
    if (
      createDepRes.status !== 201 ||
      !createDepRes.body.success ||
      !createDepRes.body.data?.id ||
      createDepRes.body.data.type !== "BLOCKS"
    ) {
      failStep(
        "[J]",
        `Add dependency HTTP ${createDepRes.status}: ${JSON.stringify(createDepRes.body)}`,
      );
    }
    const depId = createDepRes.body.data.id;
    console.log(`[J] ✓ Added dependency ${depId} (${taskAId} BLOCKS ${taskBId})`);

    // [K] PM attempts to complete B -> 409 TASK_BLOCKED_BY_DEPENDENCIES
    currentStep = "[K]";
    const completeBRes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskBId}/status`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { status: "DONE" },
      },
    );
    if (
      completeBRes.status !== 409 ||
      completeBRes.body.error?.code !== "TASK_BLOCKED_BY_DEPENDENCIES"
    ) {
      failStep(
        "[K]",
        `Expected 409 TASK_BLOCKED_BY_DEPENDENCIES, got HTTP ${completeBRes.status}: ${JSON.stringify(completeBRes.body)}`,
      );
    }
    const blockedBy = completeBRes.body.error?.details?.blockedBy ?? [];
    if (blockedBy.length !== 1 || blockedBy[0]?.id !== taskAId) {
      failStep(
        "[K]",
        `Expected blockedBy to include task A (${taskAId}), got: ${JSON.stringify(blockedBy)}`,
      );
    }
    console.log(
      `[K] ✓ DONE gate blocked completion with 409 TASK_BLOCKED_BY_DEPENDENCIES (blockedBy=[${taskAId}])`,
    );

    // [L] PM completes A -> 200 DONE
    currentStep = "[L]";
    const completeARes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskAId}/status`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { status: "DONE" },
      },
    );
    if (
      completeARes.status !== 200 ||
      !completeARes.body.success ||
      completeARes.body.data?.status !== "DONE" ||
      !completeARes.body.data.completedAt
    ) {
      failStep(
        "[L]",
        `Complete A HTTP ${completeARes.status}: ${JSON.stringify(completeARes.body)}`,
      );
    }
    console.log("[L] ✓ Completed blocker task A (status=DONE, completedAt set)");

    // [M] PM completes B -> 200 DONE (gate now passes) + cleanup team
    currentStep = "[M]";
    const completeBRes2 = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskBId}/status`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { status: "DONE" },
      },
    );
    if (
      completeBRes2.status !== 200 ||
      !completeBRes2.body.success ||
      completeBRes2.body.data?.status !== "DONE"
    ) {
      failStep(
        "[M]",
        `Expected B to complete successfully, got HTTP ${completeBRes2.status}: ${JSON.stringify(completeBRes2.body)}`,
      );
    }

    const deleteTeamRes = await fetchJson(
      `${apiBase}/teams/${createdTeamId}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    if (deleteTeamRes.status !== 200 || !deleteTeamRes.body.success) {
      failStep(
        "[M]",
        `Cleanup DELETE team HTTP ${deleteTeamRes.status}: ${JSON.stringify(deleteTeamRes.body)}`,
      );
    }
    createdTeamId = null;
    console.log("[M] ✓ Completed blocked task B (gate passed) and cleaned up team");

    console.log("✅ All 13 steps passed");
    process.exit(0);
  } catch (err: unknown) {
    const details = err instanceof Error ? err.message : String(err);
    const formatted = details.startsWith(`${currentStep} FAILED:`)
      ? details
      : `${currentStep} FAILED: ${details}`;
    console.error(formatted);

    if (createdTeamId && adminToken) {
      try {
        await fetchJson(`${apiBase}/teams/${createdTeamId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      } catch {
        // Best-effort HTTP cleanup on failure
      }
    }

    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const details = err instanceof Error ? err.message : String(err);
  console.error(`[FATAL] FAILED: ${details}`);
  process.exit(1);
});
