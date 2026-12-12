import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { checkM365 } from "./build-m365.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const SKIP_DIRS = new Set([".git", "node_modules", "dist"]);
// The build fills in the version there, and the microsoft-365-package check verifies the result.
const M365_SOURCES = "microsoft-365/";

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...walk(join(dir, entry.name)));
    } else {
      out.push(relative(root, join(dir, entry.name)));
    }
  }
  return out;
}

const files = walk(root).sort();
const json = new Map();
const jsonErrors = new Map();
for (const file of files.filter((f) => f.endsWith(".json"))) {
  try {
    json.set(file, JSON.parse(readFileSync(join(root, file), "utf8")));
  } catch (err) {
    jsonErrors.set(file, err.message);
  }
}

function versionsIn(file, doc) {
  const found = [];
  if (typeof doc.version === "string") found.push([file, doc.version]);
  for (const [i, plugin] of (Array.isArray(doc.plugins) ? doc.plugins : []).entries()) {
    if (typeof plugin?.version === "string") found.push([`${file} plugins[${i}]`, plugin.version]);
  }
  return found;
}

const URL_KEYS = ["url", "httpUrl", "serverUrl"];

function mcpUrlsIn(file, doc) {
  const found = [];
  for (const [name, server] of Object.entries(doc.mcpServers ?? {})) {
    for (const key of URL_KEYS) {
      if (typeof server?.[key] === "string") found.push([`${file} mcpServers.${name}.${key}`, server[key]]);
    }
  }
  for (const [i, remote] of (Array.isArray(doc.remotes) ? doc.remotes : []).entries()) {
    if (typeof remote?.url === "string") found.push([`${file} remotes[${i}].url`, remote.url]);
  }
  return found;
}

function readmeInstallLinkUrls() {
  const found = [];
  const readme = readFileSync(join(root, "README.md"), "utf8");
  for (const [link] of readme.matchAll(/cursor:\/\/\S+/g)) {
    const config = new URL(link).searchParams.get("config");
    found.push(["README.md Cursor link", JSON.parse(Buffer.from(config, "base64").toString("utf8")).url]);
  }
  for (const [link] of readme.matchAll(/vscode:mcp\/install\?\S+/g)) {
    const config = decodeURIComponent(link.slice("vscode:mcp/install?".length));
    found.push(["README.md VS Code link", JSON.parse(config).url]);
  }
  return found;
}

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
  }
  return fields;
}

const checks = [
  {
    name: "json-parses",
    run: () => [...jsonErrors].map(([file, msg]) => `${file} is not valid JSON: ${msg}`),
  },
  {
    name: "version-matches",
    run: () => {
      const truth = json.get("plugin.json")?.version;
      if (typeof truth !== "string") return ["plugin.json has no version"];
      return [...json]
        .filter(([file]) => !file.startsWith(M365_SOURCES))
        .flatMap(([file, doc]) => versionsIn(file, doc))
        .filter(([, v]) => v !== truth)
        .map(([where, v]) => `${where} has version ${v}, plugin.json has ${truth}`);
    },
  },
  {
    name: "mcp-url-matches",
    run: () => {
      const truth = json.get("mcp.json")?.mcpServers?.tana?.url;
      if (typeof truth !== "string") return ["mcp.json has no mcpServers.tana.url"];
      return [...[...json].flatMap(([file, doc]) => mcpUrlsIn(file, doc)), ...readmeInstallLinkUrls()]
        .filter(([, url]) => url !== truth)
        .map(([where, url]) => `${where} is ${url}, mcp.json has ${truth}`);
    },
  },
  {
    name: "skills-have-frontmatter",
    run: () => {
      const dir = join(root, "skills");
      const problems = [];
      for (const entry of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
        const skillFile = join(dir, entry.name, "SKILL.md");
        if (!existsSync(skillFile)) {
          problems.push(`skills/${entry.name} has no SKILL.md`);
          continue;
        }
        const fields = frontmatter(readFileSync(skillFile, "utf8"));
        if (!fields) {
          problems.push(`skills/${entry.name}/SKILL.md has no frontmatter`);
          continue;
        }
        for (const key of ["name", "description"]) {
          if (!fields[key]) problems.push(`skills/${entry.name}/SKILL.md frontmatter lacks ${key}`);
        }
        if (fields.name && fields.name !== entry.name) {
          problems.push(`skills/${entry.name}/SKILL.md name is ${fields.name}, folder is ${entry.name}`);
        }
      }
      return problems;
    },
  },
  {
    name: "microsoft-365-package",
    run: () => checkM365().errors,
  },
];

let failed = 0;
for (const check of checks) {
  let problems;
  try {
    problems = check.run();
  } catch (err) {
    problems = [`crashed: ${err.message}`];
  }
  for (const problem of problems) console.error(`FAIL ${check.name}: ${problem}`);
  if (problems.length === 0) console.log(`ok   ${check.name}`);
  failed += problems.length;
}
process.exit(failed ? 1 : 0);
