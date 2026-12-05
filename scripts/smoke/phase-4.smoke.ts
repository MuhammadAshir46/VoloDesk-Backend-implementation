/**
 * @file scripts/smoke/phase-4.smoke.ts
 * @description Phase 4 Operational End-to-End Smoke Test Runner (HTTP-only).
 *
 * Verifies live Tasks HTTP workflow against an active backend server (no direct
 * DB access, no imports from `src/`):
 *   [A] Health check — GET /health -> 200, { success: true }
 *   [B] Admin login (admin@fyp.local / Admin@1234) -> access token
 *   [C] Create team "Smoke Team <timestamp>" as admin -> 201, capture teamId
 *   [D] Add PM (pm@fyp.local) as team member -> 201
 *   [E] Create project "Smoke Project <timestamp>" in team -> 201, capture projectId
 *   [F] Add PM as Manager on project -> 201
 *   [G] PM login (pm@fyp.local / Admin@1234) -> PM access token
 *   [H] PM creates task "Smoke Task <timestamp>" -> 201, status=TODO
 *   [I] PM updates task priority to HIGH -> 200, priority=HIGH
 *   [J] PM changes status TODO -> IN_PROGRESS -> 200, completedAt=null
 *   [K] PM assigns dev1@fyp.local -> 200, assigneeIds includes dev1
 *   [L] PM adds subtask "Smoke Subtask" -> 200, subtasks.length === 1
 *   [M] PM changes status IN_PROGRESS -> DONE -> 200, completedAt !== null
 *   [N] PM hard-deletes task -> 200, verify GET /tasks/:id returns 404
 *   [O] Cleanup — as admin, DELETE /teams/:id (cascades project + remaining entities)
 */

interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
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

interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

interface TaskData {
  id: string;
  projectId: string;
  title: string;
  status: string;
  priority: string;
  assigneeIds: string[];
  subtasks: SubtaskItem[];
  completedAt: string | null;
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
      failStep("[A]", `HTTP ${healthRes.status}: ${JSON.stringify(healthRes.body)}`);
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
        description: "Phase 4 smoke team",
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

    // Look up seeded PM user ID via HTTP GET /users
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

    // [D] Add PM as team member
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

    // [H] PM creates task
    currentStep = "[H]";
    const createTaskRes = await fetchJson<TaskData>(
      `${apiBase}/projects/${projectId}/tasks`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { title: `Smoke Task ${timestamp}` },
      },
    );
    if (
      createTaskRes.status !== 201 ||
      !createTaskRes.body.success ||
      !createTaskRes.body.data?.id ||
      createTaskRes.body.data.status !== "TODO"
    ) {
      failStep(
        "[H]",
        `Create task HTTP ${createTaskRes.status}: ${JSON.stringify(createTaskRes.body)}`,
      );
    }
    const taskId = createTaskRes.body.data.id;
    console.log(`[H] ✓ Created task ${taskId} (status=TODO)`);

    // [I] PM updates task priority to HIGH
    currentStep = "[I]";
    const patchPriorityRes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskId}`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { priority: "HIGH" },
      },
    );
    if (
      patchPriorityRes.status !== 200 ||
      !patchPriorityRes.body.success ||
      patchPriorityRes.body.data?.priority !== "HIGH"
    ) {
      failStep(
        "[I]",
        `Update priority HTTP ${patchPriorityRes.status}: ${JSON.stringify(patchPriorityRes.body)}`,
      );
    }
    console.log("[I] ✓ Updated task priority to HIGH");

    // [J] PM changes status TODO -> IN_PROGRESS
    currentStep = "[J]";
    const statusProgressRes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskId}/status`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { status: "IN_PROGRESS" },
      },
    );
    if (
      statusProgressRes.status !== 200 ||
      !statusProgressRes.body.success ||
      statusProgressRes.body.data?.status !== "IN_PROGRESS" ||
      statusProgressRes.body.data?.completedAt !== null
    ) {
      failStep(
        "[J]",
        `Status IN_PROGRESS HTTP ${statusProgressRes.status}: ${JSON.stringify(statusProgressRes.body)}`,
      );
    }
    console.log("[J] ✓ Transitioned status TODO → IN_PROGRESS (completedAt=null)");

    // [K] Look up dev1@fyp.local, enroll as project Contributor, and assign to task
    currentStep = "[K]";
    const dev1LookupRes = await fetchJson<UserListItem[]>(
      `${apiBase}/users?search=${encodeURIComponent("dev1@fyp.local")}&limit=10`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    const dev1User =
      dev1LookupRes.status === 200 && dev1LookupRes.body.success
        ? dev1LookupRes.body.data?.find((u) => u.email === "dev1@fyp.local")
        : undefined;
    if (!dev1User) {
      failStep(
        "[K]",
        `Failed to look up dev1@fyp.local: ${JSON.stringify(dev1LookupRes.body)}`,
      );
    }

    const addDev1Res = await fetchJson(
      `${apiBase}/projects/${projectId}/members`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { userId: dev1User.id, role: "Contributor" },
      },
    );
    if (addDev1Res.status !== 201 || !addDev1Res.body.success) {
      failStep(
        "[K]",
        `Add dev1 to project HTTP ${addDev1Res.status}: ${JSON.stringify(addDev1Res.body)}`,
      );
    }

    const assignRes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskId}/assignees`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { userId: dev1User.id },
      },
    );
    if (
      assignRes.status !== 200 ||
      !assignRes.body.success ||
      !assignRes.body.data?.assigneeIds.includes(dev1User.id)
    ) {
      failStep(
        "[K]",
        `Assign dev1 HTTP ${assignRes.status}: ${JSON.stringify(assignRes.body)}`,
      );
    }
    console.log(`[K] ✓ Assigned dev1@fyp.local (${dev1User.id}) to task`);

    // [L] PM adds subtask
    currentStep = "[L]";
    const addSubtaskRes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskId}/subtasks`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { title: "Smoke Subtask" },
      },
    );
    if (
      addSubtaskRes.status !== 200 ||
      !addSubtaskRes.body.success ||
      addSubtaskRes.body.data?.subtasks.length !== 1
    ) {
      failStep(
        "[L]",
        `Add subtask HTTP ${addSubtaskRes.status}: ${JSON.stringify(addSubtaskRes.body)}`,
      );
    }
    console.log("[L] ✓ Added subtask (subtasks.length === 1)");

    // [M] PM changes status IN_PROGRESS -> DONE
    currentStep = "[M]";
    const statusDoneRes = await fetchJson<TaskData>(
      `${apiBase}/tasks/${taskId}/status`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${pmToken}` },
        body: { status: "DONE" },
      },
    );
    if (
      statusDoneRes.status !== 200 ||
      !statusDoneRes.body.success ||
      statusDoneRes.body.data?.status !== "DONE" ||
      statusDoneRes.body.data?.completedAt === null
    ) {
      failStep(
        "[M]",
        `Status DONE HTTP ${statusDoneRes.status}: ${JSON.stringify(statusDoneRes.body)}`,
      );
    }
    console.log("[M] ✓ Transitioned status IN_PROGRESS → DONE (completedAt set)");

    // [N] PM hard-deletes task and verifies 404 on GET
    currentStep = "[N]";
    const deleteTaskRes = await fetchJson(`${apiBase}/tasks/${taskId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${pmToken}` },
    });
    if (deleteTaskRes.status !== 200 || !deleteTaskRes.body.success) {
      failStep(
        "[N]",
        `Delete task HTTP ${deleteTaskRes.status}: ${JSON.stringify(deleteTaskRes.body)}`,
      );
    }

    const verifyDeletedRes = await fetchJson(`${apiBase}/tasks/${taskId}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${pmToken}` },
    });
    if (verifyDeletedRes.status !== 404) {
      failStep(
        "[N]",
        `Expected 404 after delete, got HTTP ${verifyDeletedRes.status}: ${JSON.stringify(verifyDeletedRes.body)}`,
      );
    }
    console.log("[N] ✓ Hard-deleted task and verified GET /tasks/:id → 404");

    // [O] Cleanup team (cascades project + remaining data)
    currentStep = "[O]";
    const deleteTeamRes = await fetchJson(
      `${apiBase}/teams/${createdTeamId}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    if (deleteTeamRes.status !== 200 || !deleteTeamRes.body.success) {
      failStep(
        "[O]",
        `Cleanup DELETE team HTTP ${deleteTeamRes.status}: ${JSON.stringify(deleteTeamRes.body)}`,
      );
    }
    createdTeamId = null;
    console.log("[O] ✓ Cleaned up temporary smoke team");

    console.log("✅ All 15 steps passed");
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
