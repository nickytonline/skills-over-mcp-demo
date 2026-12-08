import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { loadSkillCatalog, parseFrontmatter } from "./skills.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "group-skills-test-"));
  roots.push(root);
  mkdirSync(join(root, "employee"));

  return root;
}

describe("skill catalog validation", () => {
  it("requires an explicit valid access rule and valid frontmatter", () => {
    expect(
      parseFrontmatter(
        "---\r\nname: employee\r\ndescription: A skill\r\nmetadata:\r\n  groups: developer\r\n---\r\nbody",
      ).access,
    ).toEqual(["developer"]);

    expect(
      parseFrontmatter(
        "---\nname: employee\ndescription: A skill\nmetadata:\n  groups: onboarder developer\n---\nbody",
      ).access,
    ).toEqual(["onboarder", "developer"]);

    for (const text of [
      "body",
      "---\nname: employee\n---\nbody",
      "---\nname: employee\ndescription: Skill\nmetadata:\n  groups: admin\n---\nbody",
      "---\nname: employee\ndescription: Skill\n---\nbody",
      '---\nname: employee\ndescription: Skill\nmetadata:\n  groups: ""\n---\nbody',
      "---\nname: employee\ndescription: Skill\naccess: developer\n---\nbody",
    ]) {
      expect(() => parseFrontmatter(text)).toThrow();
    }
  });

  it("fails startup on name mismatch, missing SKILL.md or unreadable root", () => {
    const root = fixture();
    expect(() => loadSkillCatalog(root)).toThrow("must contain SKILL.md");
    writeFileSync(
      join(root, "employee", "SKILL.md"),
      "---\nname: wrong\ndescription: Skill\nmetadata:\n  groups: developer\n---\nbody",
    );
    expect(() => loadSkillCatalog(root)).toThrow("must match");
    expect(() => loadSkillCatalog(join(root, "employee", "SKILL.md"))).toThrow(
      "Unable to read",
    );
  });

  it("ignores hidden files and symlinks, rejecting malformed UTF-8 support", () => {
    const root = fixture();
    writeFileSync(
      join(root, "employee", "SKILL.md"),
      "---\nname: employee\ndescription: Skill\nmetadata:\n  groups: developer\n---\nbody",
    );
    writeFileSync(join(root, "employee", ".secret"), "private");
    symlinkSync("/etc/passwd", join(root, "employee", "outside.txt"));
    expect(loadSkillCatalog(root).files.size).toBe(1);
    writeFileSync(join(root, "employee", "bad.txt"), Buffer.from([0xff]));
    expect(() => loadSkillCatalog(root)).toThrow("not valid UTF-8");
  });
});
