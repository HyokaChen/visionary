import type { DocumentKind } from "@visionary/core";

export interface DocumentSummary {
  id: string;
  title: string;
  kind: DocumentKind;
  updatedAt: string;
}

export interface CreateDocumentInput {
  kind: DocumentKind;
  title?: string;
}

type RawRecord = Record<string, unknown>;

function normalizeDocument(raw: RawRecord): DocumentSummary {
  const kind = String(raw.kind ?? "document");
  return {
    id: String(raw.id ?? ""),
    title: String(raw.title ?? "Untitled"),
    kind: kind === "database" || kind === "presentation" ? kind : "document",
    updatedAt: String(raw["updated-at"] ?? raw.updatedAt ?? new Date().toISOString()),
  };
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed: ${response.status}`);
  }
  return response;
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const response = await request("/api/documents");
  const values = (await response.json()) as RawRecord[];
  return values.map(normalizeDocument);
}

export async function getDocument(id: string): Promise<DocumentSummary> {
  const response = await request(`/api/documents/${encodeURIComponent(id)}`);
  return normalizeDocument((await response.json()) as RawRecord);
}

export async function createDocument(input: CreateDocumentInput): Promise<DocumentSummary> {
  const response = await request("/api/documents", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return normalizeDocument((await response.json()) as RawRecord);
}
