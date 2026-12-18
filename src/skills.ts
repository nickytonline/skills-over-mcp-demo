import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type Resource,
  ResourceNotFoundError,
} from "@modelcontextprotocol/server";
import { Result, Schema } from "effect";
import { parse as parseYaml } from "yaml";
import { JsonObjectSchema, type JsonValue } from "./lib/json.ts";
import { toMcpSchema } from "./lib/mcp-schema.ts";
import type { Identity } from "./identity.ts";

// Cache hints are advice to well-behaved clients, never authorization: every
// request is filtered again from its own verified identity.
const CACHE_TTL_MS = 0;
const PRIVATE = "private" as const;
const MAX_SKILL_RESOURCES = 512;
const MAX_SKILL_BYTES = 16_777_216;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Matches a fence line consisting of only "---", tolerating trailing
// whitespace and CRLF line endings so minor formatting slips in a
// hand-edited SKILL.md don't crash catalog loading at startup.
const OPENING_FENCE = /^---[ \t]*\r?\n/;
const CLOSING_FENCE = /\r?\n---[ \t]*\r?\n/;

type SkillResource = {
  uri: string;
  digest: string;
  size: number;
};

const FrontmatterName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(SKILL_NAME_PATTERN),
);

const FrontmatterDescription = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1024),
);

const GROUPS = ["onboarder", "developer"] as const;

type Group = (typeof GROUPS)[number];

const AccessSchema = Schema.Array(Schema.Literals(GROUPS)).check(
  Schema.isMinLength(1),
);

const MetadataSchema = Schema.Struct({ groups: Schema.String });

const MissingDirectory = Schema.Struct({
  code: Schema.Literal("ENOENT"),
});

type SkillFrontmatter = {
  readonly name: string;
  readonly description: string;
  readonly access: readonly Group[];
};

type SkillEntry = {
  uri: string;
  frontmatter: SkillFrontmatter;
  resources: SkillResource[];
};

type SkillFile = {
  skillName: string;
  relativePath: string;
  uri: string;
  bytes: Buffer;
  text: string;
  mimeType: string;
  description?: string;
};

type LoadedSkill = {
  entry: SkillEntry;
  files: SkillFile[];
};

type SkillCatalog = {
  entries: SkillEntry[];
  files: Map<string, SkillFile>;
};

const skillsRoot = fileURLToPath(new URL("../skills/", import.meta.url));

function requireFrontmatterField(
  value: JsonValue | undefined,
  schema: Schema.Codec<string>,
  message: string,
): string {
  const decoded = Schema.decodeUnknownResult(schema)(value);

  if (Result.isFailure(decoded)) {
    throw new Error(message);
  }

  return decoded.success;
}

export function parseFrontmatter(document: string): SkillFrontmatter {
  const opening = OPENING_FENCE.exec(document);

  if (!opening) {
    throw new Error("Skill SKILL.md must start with YAML frontmatter");
  }

  const body = document.slice(opening[0].length);
  const closing = CLOSING_FENCE.exec(body);

  if (!closing) {
    throw new Error("Skill SKILL.md has no closing YAML frontmatter marker");
  }

  const parsed = Schema.decodeUnknownResult(JsonObjectSchema)(
    parseYaml(body.slice(0, closing.index)),
  );

  if (Result.isFailure(parsed)) {
    throw new Error("Skill frontmatter must be a YAML mapping");
  }

  const name = requireFrontmatterField(
    parsed.success.name,
    FrontmatterName,
    "Skill frontmatter name must be 1-64 characters of lowercase letters, digits, and single hyphens",
  );

  const description = requireFrontmatterField(
    parsed.success.description,
    FrontmatterDescription,
    "Skill frontmatter must include a 1-1024 character description",
  );

  const metadata = Schema.decodeUnknownSync(MetadataSchema)(
    parsed.success.metadata,
  );

  const access = Schema.decodeUnknownSync(AccessSchema)(
    metadata.groups.split(/[\s,]+/).filter(Boolean),
  );

  return { name, description, access };
}

function mimeTypeFor(relativePath: string): string {
  if (relativePath.endsWith(".md")) return "text/markdown";

  if (relativePath.endsWith(".json")) return "application/json";

  if (relativePath.endsWith(".txt")) return "text/plain";

  if (relativePath.endsWith(".csv")) return "text/csv";

  return "application/octet-stream";
}

function skillUri(skillName: string, relativePath: string): string {
  return `skill://${skillName}/${relativePath}`;
}

function collectSkillFiles(
  directory: string,
  skillName: string,
  prefix = "",
  files: SkillFile[] = [],
): SkillFile[] {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => left.name.localeCompare(right.name),
  )) {
    if (entry.name.startsWith(".")) continue;

    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      collectSkillFiles(path, skillName, relativePath, files);
      continue;
    }

    if (!entry.isFile()) continue;

    const bytes = readFileSync(path);
    const mimeType = mimeTypeFor(relativePath);
    const text = bytes.toString("utf8");

    if (
      mimeType !== "application/octet-stream" &&
      !Buffer.from(text, "utf8").equals(bytes)
    ) {
      throw new Error(
        `Skill file ${skillName}/${relativePath} is not valid UTF-8`,
      );
    }

    files.push({
      skillName,
      relativePath,
      uri: skillUri(skillName, relativePath),
      bytes,
      text,
      mimeType,
    });
  }

  return files;
}

function loadSkill(directoryName: string, directory: string): LoadedSkill {
  const files = collectSkillFiles(directory, directoryName);
  const skillFile = files.find((file) => file.relativePath === "SKILL.md");

  if (!skillFile) {
    throw new Error(`Skill directory ${directoryName} must contain SKILL.md`);
  }

  const frontmatter = parseFrontmatter(skillFile.text);

  if (frontmatter.name !== directoryName) {
    throw new Error(
      `Skill name ${frontmatter.name} must match its directory name ${directoryName}`,
    );
  }

  skillFile.description = frontmatter.description;

  if (files.length > MAX_SKILL_RESOURCES) {
    throw new Error(
      `Skill ${directoryName} has ${files.length} files, above the ${MAX_SKILL_RESOURCES} file limit`,
    );
  }

  const totalBytes = files.reduce(
    (sum, file) => sum + file.bytes.byteLength,
    0,
  );

  if (totalBytes > MAX_SKILL_BYTES) {
    throw new Error(
      `Skill ${directoryName} is ${totalBytes} bytes, above the ${MAX_SKILL_BYTES} byte limit`,
    );
  }

  const resources = files
    .slice()
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
    .map((file) => ({
      uri: file.uri,
      digest: `sha256:${createHash("sha256").update(file.bytes).digest("hex")}`,
      size: file.bytes.byteLength,
    }));

  return {
    entry: {
      uri: skillUri(directoryName, "SKILL.md"),
      frontmatter,
      resources,
    },
    files,
  };
}

function isMissingDirectory(cause: unknown): boolean {
  return Schema.is(MissingDirectory)(cause);
}

/** Reads `skills/`. A missing or empty directory means the server publishes no skills. */
export function loadSkillCatalog(root: string): SkillCatalog {
  let directoryEntries;

  try {
    directoryEntries = readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (isMissingDirectory(error)) {
      return { entries: [], files: new Map() };
    }

    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read skills directory ${root}: ${message}`);
  }

  const skills = directoryEntries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => loadSkill(entry.name, join(root, entry.name)));

  return {
    entries: skills.map((skill) => skill.entry),
    files: new Map(
      skills.flatMap((skill) => skill.files.map((file) => [file.uri, file])),
    ),
  };
}

const catalog = loadSkillCatalog(skillsRoot);

export function authorizedCatalog(identity: Identity): SkillCatalog {
  const entries = catalog.entries.filter((entry) =>
    entry.frontmatter.access.some((group) => identity.groups.includes(group)),
  );

  const names = new Set(entries.map((entry) => entry.frontmatter.name));
  const files = new Map<string, SkillFile>();

  for (const [uri, file] of catalog.files) {
    if (names.has(file.skillName)) files.set(uri, file);
  }

  return { entries, files };
}

const listSkillsParams = toMcpSchema(
  Schema.Struct({ cursor: Schema.optional(Schema.String) }),
);

const uriParams = toMcpSchema(Schema.Struct({ uri: Schema.String }));

function invalidParams(message: string): ProtocolError {
  return new ProtocolError(ProtocolErrorCode.InvalidParams, message);
}

// Every not-found answer is built from the caller's own URI and nothing else,
// so a skill that exists but is denied is indistinguishable from one that
// does not exist. Changing this per case would let callers probe the catalog.
function unavailable(uri: string): ResourceNotFoundError {
  return new ResourceNotFoundError(uri, "Resource not found");
}

function readResource(file: SkillFile) {
  const content =
    file.mimeType === "application/octet-stream"
      ? {
          uri: file.uri,
          mimeType: file.mimeType,
          blob: file.bytes.toString("base64"),
        }
      : { uri: file.uri, mimeType: file.mimeType, text: file.text };

  return { contents: [content], ttlMs: CACHE_TTL_MS, cacheScope: PRIVATE };
}

/**
 * Server instructions are the discovery fallback for hosts that read
 * instructions but do not yet surface the Skills extension. They name only
 * this identity's skills, so they must be filtered like every other surface.
 */
export function getSkillsInstructions(skillCatalog: SkillCatalog): string {
  const uris = skillCatalog.entries.map((entry) => entry.uri);

  if (uris.length === 0) return "";

  const listed =
    uris.length === 1
      ? uris[0]
      : `${uris.slice(0, -1).join(", ")} and ${uris[uris.length - 1]}`;

  return `This server publishes Agent Skills for the signed-in employee at ${listed}. Discover them with skills/list, load one with skills/get, and read its skill:// files with resources/read before performing the workflow. Produce the requested draft from those materials; do not claim external actions occurred. The catalog is private to this verified identity; never reuse it for another user. The host remains responsible for trust and approval before loading guidance.`;
}

/**
 * Publishes one identity's filtered catalog over the Skills extension and
 * resources. Handlers are set directly instead of through registerResource so
 * that resources/read and skills/get share one not-found path. Directory reads
 * are intentionally not advertised.
 */
export function registerSkills(
  server: McpServer,
  skillCatalog: SkillCatalog,
): void {
  const entriesByUri = new Map(
    skillCatalog.entries.map((entry) => [entry.uri, entry]),
  );

  server.server.registerCapabilities({
    resources: {},
    extensions: { "io.modelcontextprotocol/skills": {} },
  });

  server.server.setRequestHandler(
    "resources/list",
    { params: listSkillsParams },
    async ({ cursor }) => {
      if (cursor !== undefined) {
        throw invalidParams("Unknown resources/list cursor");
      }

      const resources = [...skillCatalog.files.values()].map((file) => {
        const resource: Resource = {
          uri: file.uri,
          name:
            file.relativePath === "SKILL.md"
              ? file.skillName
              : `${file.skillName}/${file.relativePath}`,
          mimeType: file.mimeType,
        };

        if (file.description !== undefined) {
          resource.description = file.description;
        }

        return resource;
      });

      return {
        resources,
        ttlMs: CACHE_TTL_MS,
        cacheScope: PRIVATE,
      };
    },
  );

  server.server.setRequestHandler(
    "resources/read",
    { params: uriParams },
    async ({ uri }) => {
      const file = skillCatalog.files.get(uri);

      if (!file) throw unavailable(uri);

      return readResource(file);
    },
  );

  server.server.setRequestHandler(
    "skills/list",
    { params: listSkillsParams },
    async ({ cursor }) => {
      // The catalog fits in one page. Reject a defined cursor until real pagination exists.
      if (cursor !== undefined) {
        throw invalidParams("Unknown skills/list cursor");
      }

      return {
        resultType: "complete",
        skills: skillCatalog.entries,
        ttlMs: CACHE_TTL_MS,
        cacheScope: PRIVATE,
      };
    },
  );

  server.server.setRequestHandler(
    "skills/get",
    { params: uriParams },
    async ({ uri }) => {
      const skill = entriesByUri.get(uri);

      if (!skill) throw unavailable(uri);

      return {
        resultType: "complete",
        skill,
        ttlMs: CACHE_TTL_MS,
        cacheScope: PRIVATE,
      };
    },
  );
}
