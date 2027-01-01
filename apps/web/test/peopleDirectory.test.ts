import { beforeEach, describe, expect, it } from "vitest";
import {
  loadPeopleDirectory,
  mergePeople,
  rememberPeople,
  rememberPerson,
} from "@/people/directory";

describe("people directory", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("deduplicates by id and case-insensitive name", () => {
    const merged = mergePeople(
      [{ id: "u1", name: "Ada" }],
      [{ id: "u1", name: "Ada Lovelace", color: "#0D9488" }],
      [{ id: "u2", name: "ada" }],
      [{ id: "u3", name: "Grace", color: "#4F46E5" }],
    );
    expect(merged).toEqual([
      { id: "u1", name: "Ada Lovelace", color: "#0D9488" },
      { id: "u3", name: "Grace", color: "#4F46E5" },
    ]);
  });

  it("persists directory entries and reuses a person by name", () => {
    rememberPeople([{ id: "u1", name: "Ada", color: "#0D9488" }]);
    const first = rememberPerson("Grace");
    const second = rememberPerson("grace");
    expect(first).not.toBeNull();
    expect(second?.id).toBe(first?.id);
    expect(loadPeopleDirectory().map((person) => person.name)).toEqual([
      "Ada",
      "Grace",
    ]);
  });
});
