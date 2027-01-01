type RawRecord = Record<string, unknown>;

export interface EnterpriseDirectoryUser {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  departmentIds: string[];
}

export interface EnterpriseDirectoryResult {
  syncedAt: string;
  users: EnterpriseDirectoryUser[];
  departments: { id: string; name: string; parentId: string | null }[];
}

function stringValue(record: RawRecord, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return "";
}

function normalizeUser(value: unknown): EnterpriseDirectoryUser | null {
  if (!value || typeof value !== "object") return null;
  const record = value as RawRecord;
  const id = stringValue(record, "id");
  const name = stringValue(record, "name");
  if (!id || !name) return null;
  const departmentIds = record["department-ids"] ?? record.departmentIds;
  return {
    id,
    name,
    ...(stringValue(record, "email") ? { email: stringValue(record, "email") } : {}),
    ...(stringValue(record, "avatar-url", "avatarUrl")
      ? { avatarUrl: stringValue(record, "avatar-url", "avatarUrl") }
      : {}),
    departmentIds: Array.isArray(departmentIds)
      ? departmentIds.filter((item): item is string => typeof item === "string")
      : [],
  };
}

function normalizeDepartment(
  value: unknown,
): { id: string; name: string; parentId: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const record = value as RawRecord;
  const id = stringValue(record, "id");
  const name = stringValue(record, "name");
  if (!id || !name) return null;
  const parent = record["parent-id"] ?? record.parentId;
  return { id, name, parentId: typeof parent === "string" && parent.length > 0 ? parent : null };
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Directory request failed: ${response.status}`);
  }
  return response;
}

export async function searchEnterpriseDirectory(
  query: string,
  signal?: AbortSignal,
): Promise<EnterpriseDirectoryResult> {
  const response = await request(
    `/api/directory/users?q=${encodeURIComponent(query.trim())}&limit=50`,
    { signal },
  );
  const raw = (await response.json()) as RawRecord;
  const users = Array.isArray(raw.users)
    ? raw.users.map(normalizeUser).filter((user): user is EnterpriseDirectoryUser => Boolean(user))
    : [];
  const departments = Array.isArray(raw.departments)
    ? raw.departments
        .map(normalizeDepartment)
        .filter(
          (department): department is { id: string; name: string; parentId: string | null } =>
            Boolean(department),
        )
    : [];
  return {
    syncedAt: stringValue(raw, "synced-at", "syncedAt"),
    users,
    departments,
  };
}

export async function syncEnterpriseDirectory(): Promise<{
  syncedAt: string;
  userCount: number;
  departmentCount: number;
}> {
  const response = await request("/api/directory/sync", { method: "POST" });
  const raw = (await response.json()) as RawRecord;
  const count = (record: RawRecord, ...keys: string[]): number => {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "number") return value;
    }
    return 0;
  };
  return {
    syncedAt: stringValue(raw, "synced-at", "syncedAt"),
    userCount: count(raw, "user-count", "userCount"),
    departmentCount: count(raw, "department-count", "departmentCount"),
  };
}
