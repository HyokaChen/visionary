import { createUuid, type PersonValue } from "@visionary/core";

export interface DirectoryPerson {
  id: string;
  name: string;
  color?: string;
}

const STORAGE_KEY = "visionary.people.directory";
const MAX_ENTRIES = 500;
const PALETTE = ["#0D9488", "#4F46E5", "#C2410C", "#7C3AED", "#0369A1", "#BE123C"];

function personColor(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

function parsePerson(value: unknown): DirectoryPerson | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") return null;
  const name = record.name.trim().slice(0, 80);
  if (!name) return null;
  const color =
    typeof record.color === "string" && /^#[0-9A-Fa-f]{6}$/.test(record.color)
      ? record.color
      : personColor(name);
  return { id: record.id, name, color };
}

export function loadPeopleDirectory(): DirectoryPerson[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const people: DirectoryPerson[] = [];
    for (const item of parsed) {
      const person = parsePerson(item);
      if (person) people.push(person);
    }
    return people;
  } catch {
    return [];
  }
}

export function mergePeople(
  ...groups: readonly (readonly (DirectoryPerson | PersonValue)[])[]
): DirectoryPerson[] {
  const byId = new Map<string, DirectoryPerson>();
  const byName = new Map<string, DirectoryPerson>();
  for (const group of groups) {
    for (const source of group) {
      const person = parsePerson(source);
      if (!person) continue;
      const normalizedName = person.name.toLowerCase();
      const byIdExisting = byId.get(person.id);
      if (byIdExisting) {
        if (byIdExisting.name !== person.name) {
          byIdExisting.name = person.name;
          byName.set(normalizedName, byIdExisting);
        }
        if (person.color) byIdExisting.color = person.color;
        continue;
      }
      const byNameExisting = byName.get(normalizedName);
      if (byNameExisting) {
        if (!byNameExisting.color && person.color) byNameExisting.color = person.color;
        continue;
      }
      byId.set(person.id, person);
      byName.set(normalizedName, person);
    }
  }
  return [...byId.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}

export function rememberPeople(people: readonly DirectoryPerson[]): void {
  if (typeof localStorage === "undefined" || people.length === 0) return;
  const merged = mergePeople(loadPeopleDirectory(), people);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged.slice(0, MAX_ENTRIES)));
  } catch {
    // Storage can be full or disabled; the in-memory directory still works.
  }
}

export function rememberPerson(name: string): DirectoryPerson | null {
  const trimmed = name.trim().slice(0, 80);
  if (!trimmed) return null;
  const existing = mergePeople(loadPeopleDirectory()).find(
    (person) => person.name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (existing) return existing;
  const person: DirectoryPerson = {
    id: createUuid(),
    name: trimmed,
    color: personColor(trimmed),
  };
  rememberPeople([person]);
  return person;
}
