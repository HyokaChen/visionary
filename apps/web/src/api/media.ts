export interface UploadedMedia {
  url: string;
  name: string;
  contentType: string;
  size: number;
}

type RawMedia = Record<string, unknown>;

export async function uploadMedia(file: File): Promise<UploadedMedia> {
  const body = new FormData();
  body.append("file", file);
  const response = await fetch("/api/media", { method: "POST", body });
  if (!response.ok) {
    const text = await response.text();
    let detail = text;
    try {
      const payload = JSON.parse(text) as { error?: unknown };
      if (typeof payload.error === "string") detail = payload.error;
    } catch {
      // Keep the raw response body when it is not JSON.
    }
    throw new Error(detail || `Upload failed: ${response.status}`);
  }
  const raw = (await response.json()) as RawMedia;
  const relative = String(raw.url ?? "");
  if (!relative) throw new Error("Upload response is missing a URL");
  return {
    url: new URL(relative, window.location.origin).toString(),
    name: String(raw.name ?? file.name),
    contentType: String(raw.contentType ?? raw["content-type"] ?? file.type),
    size: Number(raw.size ?? file.size),
  };
}
