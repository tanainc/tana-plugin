#!/usr/bin/env node
// Builds the Microsoft 365 Copilot app package from microsoft-365/ plus facts that live elsewhere in the repo.
//   node scripts/build-m365.mjs                  build dist/tana-microsoft-365-<version>.zip
//   node scripts/build-m365.mjs --with-skills    also package the skills as agent_skills (preview in Microsoft 365)
//   node scripts/build-m365.mjs --check          validate only; needs no auth config id and writes nothing
// The OAuth auth config id comes from --auth-config-id <id>, M365_AUTH_CONFIG_ID, or the committed ai-plugin.json.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodePng, readPngHeader } from "./m365-png.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_DIR = "microsoft-365";

// implement-from-meeting writes code in a repository, which Copilot cannot do.
export const EXCLUDED_SKILLS = ["implement-from-meeting"];
export const AUTH_CONFIG_PLACEHOLDER = "REPLACE_WITH_TEAMS_DEVELOPER_PORTAL_OAUTH_CONFIG_ID";

const MANIFEST = "manifest.json";
const AGENT = "declarativeAgent.json";
const PLUGIN = "ai-plugin.json";
const ICONS = { "color.png": [192, 192], "outline.png": [32, 32] };
const MAX_INSTRUCTIONS = 8000;
const MAX_SKILLS = 8;
const MAX_SKILL_CHARS = 20000;
const MIN_STARTERS = 3;

const readText = (root, path) => readFileSync(join(root, path), "utf8");
const readJson = (root, path) => JSON.parse(readText(root, path));

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const raw = kv[2].trim();
    fields[kv[1]] = raw.startsWith('"')
      ? JSON.parse(raw)
      : raw.startsWith("'")
        ? raw.slice(1, -1).replaceAll("''", "'")
        : raw;
  }
  return fields;
}

export function readSkills(root = ROOT) {
  return readdirSync(join(root, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !EXCLUDED_SKILLS.includes(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((folder) => {
      const text = readText(root, join("skills", folder, "SKILL.md"));
      return { folder, text, ...frontmatter(text) };
    });
}

export function buildInstructions(root = ROOT) {
  const preamble = readText(root, join(SOURCE_DIR, "instructions-preamble.md")).trim();
  const skills = readSkills(root)
    .map((skill) => `- ${skill.name}: ${skill.description}`)
    .join("\n");
  return `${preamble}\n\n## What you can do with Tana\n\nEach item is a kind of request and how to handle it.\n\n${skills}\n`;
}

function derivedValues(root) {
  const plugin = readJson(root, "plugin.json");
  return {
    version: plugin.version,
    homepage: plugin.homepage,
    contactEmail: plugin.author?.email,
    privacyUrl: readJson(root, ".claude-plugin/plugin.json").privacyPolicyUrl,
    mcpUrl: readJson(root, "mcp.json").mcpServers?.tana?.url,
    instructions: buildInstructions(root),
  };
}

function fillTokens(value, values) {
  if (typeof value === "string") {
    return value.replace(/\{\{(\w+)\}\}/g, (token, key) => (values[key] === undefined ? token : values[key]));
  }
  if (Array.isArray(value)) return value.map((item) => fillTokens(item, values));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillTokens(item, values)]));
  }
  return value;
}

// Returns the package contents and every problem found. authConfigId: undefined keeps the committed value.
export function preparePackage({ root = ROOT, withSkills = false, authConfigId } = {}) {
  const errors = [];
  const notices = [];
  const values = derivedValues(root);
  for (const [key, value] of Object.entries(values)) {
    if (!value) errors.push(`derived value "${key}" is empty; check the file it comes from`);
  }

  const manifest = fillTokens(readJson(root, join(SOURCE_DIR, MANIFEST)), values);
  const agent = fillTokens(readJson(root, join(SOURCE_DIR, AGENT)), values);
  const plugin = fillTokens(readJson(root, join(SOURCE_DIR, PLUGIN)), values);
  const skills = withSkills ? readSkills(root) : [];
  if (withSkills) agent.agent_skills = skills.map((skill) => ({ folder: `skills/${skill.folder}` }));

  const auth = plugin.runtimes?.find((runtime) => runtime.type === "RemoteMCPServer")?.auth;
  if (!auth) errors.push(`${PLUGIN}: no RemoteMCPServer runtime with auth`);
  else if (authConfigId) auth.reference_id = authConfigId;
  else if (auth.reference_id === AUTH_CONFIG_PLACEHOLDER) {
    notices.push(
      `${PLUGIN} still holds the auth config id placeholder. A build needs --auth-config-id <id> or M365_AUTH_CONFIG_ID until the real id is committed.`,
    );
  }

  const json = { [MANIFEST]: manifest, [AGENT]: agent, [PLUGIN]: plugin };
  for (const [file, content] of Object.entries(json)) {
    const leftover = JSON.stringify(content).match(/\{\{\w*\}\}/g);
    if (leftover) errors.push(`${file}: unresolved token(s) ${[...new Set(leftover)].join(", ")}`);
  }

  const limit = (label, text, max) => {
    if (typeof text !== "string" || !text.trim()) errors.push(`${label} is missing`);
    else if (text.length > max) errors.push(`${label} is ${text.length} characters; the limit is ${max}`);
  };
  limit(`${MANIFEST} name.short`, manifest.name?.short, 30);
  limit(`${MANIFEST} name.full`, manifest.name?.full, 100);
  limit(`${MANIFEST} description.short`, manifest.description?.short, 80);
  limit(`${MANIFEST} description.full`, manifest.description?.full, 4000);
  limit(`${MANIFEST} developer.name`, manifest.developer?.name, 32);
  limit(`${AGENT} name`, agent.name, 100);
  limit(`${AGENT} description`, agent.description, 1000);
  limit(`${AGENT} instructions`, agent.instructions, MAX_INSTRUCTIONS);
  limit(`${PLUGIN} name_for_human`, plugin.name_for_human, 20);
  limit(`${PLUGIN} description_for_human`, plugin.description_for_human, 100);

  if (!/^\d+\.\d+\.\d+$/.test(manifest.version ?? ""))
    errors.push(`${MANIFEST} version "${manifest.version}" is not x.y.z`);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(manifest.id ?? "")) {
    errors.push(`${MANIFEST} id is not a lowercase GUID`);
  }

  const names = new Set([manifest.name?.short, manifest.name?.full, agent.name, plugin.name_for_human].filter(Boolean));
  if (names.size !== 1)
    errors.push(`the app name differs between the three files: ${[...names].map((n) => `"${n}"`).join(", ")}`);

  const starters = agent.conversation_starters ?? [];
  if (starters.length < MIN_STARTERS || starters.length > 12) {
    errors.push(`${AGENT} has ${starters.length} conversation starters; it needs ${MIN_STARTERS} to 12`);
  }
  const actions = agent.actions ?? [];
  if (actions.length < 1 || actions.length > 10)
    errors.push(`${AGENT} has ${actions.length} actions; it needs 1 to 10`);
  if (/\[\[|\]\]/.test(JSON.stringify(agent))) errors.push(`${AGENT} contains [[ or ]], which the schema forbids here`);

  const packageFiles = new Set([MANIFEST, AGENT, PLUGIN, ...Object.keys(ICONS)]);
  const references = [
    manifest.icons?.color,
    manifest.icons?.outline,
    ...(manifest.copilotAgents?.declarativeAgents ?? []).map((ref) => ref.file),
    ...actions.map((action) => action.file),
  ];
  for (const ref of references) {
    if (!packageFiles.has(ref)) errors.push(`a manifest references "${ref}", which is not in the package`);
  }

  const icons = {};
  for (const [file, [width, height]] of Object.entries(ICONS)) {
    const path = join(root, SOURCE_DIR, file);
    if (!existsSync(path)) {
      errors.push(`${SOURCE_DIR}/${file} is missing`);
      continue;
    }
    icons[file] = readFileSync(path);
    try {
      const header = readPngHeader(icons[file]);
      if (header.width !== width || header.height !== height) {
        errors.push(`${file} is ${header.width}x${header.height}; it must be ${width}x${height}`);
      }
      const { rgba } = decodePng(icons[file]);
      const alphas = [];
      let coloured = false;
      for (let i = 0; i < rgba.length; i += 4) {
        alphas.push(rgba[i + 3]);
        if (rgba[i + 3] > 0 && (rgba[i] !== 255 || rgba[i + 1] !== 255 || rgba[i + 2] !== 255)) coloured = true;
      }
      if (file === "color.png" && alphas.some((a) => a !== 255))
        errors.push("color.png must be fully opaque (full-bleed background)");
      if (file === "outline.png" && coloured) errors.push("outline.png must be white only");
      if (file === "outline.png" && !alphas.some((a) => a === 0))
        errors.push("outline.png must have a transparent background");
    } catch (error) {
      errors.push(`${file}: ${error.message}`);
    }
  }

  for (const skill of withSkills ? skills : readSkills(root)) {
    if (skill.name !== skill.folder)
      errors.push(`skills/${skill.folder}: frontmatter name "${skill.name}" must equal the folder name`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(skill.folder))
      errors.push(`skills/${skill.folder}: folder name is not kebab-case`);
    if (!skill.description) errors.push(`skills/${skill.folder}: frontmatter has no description`);
    if (skill.text.length >= MAX_SKILL_CHARS) {
      errors.push(
        `skills/${skill.folder}/SKILL.md is ${skill.text.length} characters; it must be under ${MAX_SKILL_CHARS}`,
      );
    }
  }
  if (withSkills && skills.length > MAX_SKILLS)
    errors.push(`${skills.length} skills; agent_skills takes at most ${MAX_SKILLS}`);

  return {
    errors,
    notices,
    version: values.version,
    instructionsLength: agent.instructions?.length ?? 0,
    placeholder: auth?.reference_id === AUTH_CONFIG_PLACEHOLDER,
    json,
    icons,
    skillFolders: skills.map((skill) => skill.folder),
  };
}

// For scripts/check.mjs: validates both package variants without an auth config id and writes nothing.
export function checkM365({ root = ROOT } = {}) {
  const errors = [];
  const notices = [];
  let instructionsLength = 0;
  for (const withSkills of [false, true]) {
    const result = preparePackage({ root, withSkills });
    const label = withSkills ? "microsoft-365 (with skills)" : "microsoft-365";
    errors.push(...result.errors.map((error) => `${label}: ${error}`));
    if (!withSkills) {
      notices.push(...result.notices);
      instructionsLength = result.instructionsLength;
    }
  }
  return { errors, notices, instructionsLength };
}

export function buildM365({ root = ROOT, withSkills = false, authConfigId } = {}) {
  const result = preparePackage({ root, withSkills, authConfigId });
  if (result.placeholder) {
    result.errors.push(
      `no auth config id: pass --auth-config-id <id> or set M365_AUTH_CONFIG_ID, or commit the real id in ${SOURCE_DIR}/${PLUGIN}`,
    );
  }
  if (result.errors.length) return { ...result, zipPath: undefined };

  const stage = mkdtempSync(join(tmpdir(), "tana-m365-"));
  try {
    for (const [file, content] of Object.entries(result.json))
      writeFileSync(join(stage, file), `${JSON.stringify(content, null, 2)}\n`);
    for (const [file, content] of Object.entries(result.icons)) writeFileSync(join(stage, file), content);
    for (const folder of result.skillFolders)
      cpSync(join(root, "skills", folder), join(stage, "skills", folder), { recursive: true });

    mkdirSync(join(root, "dist"), { recursive: true });
    const zipPath = join(root, "dist", `tana-microsoft-365-${result.version}${withSkills ? "-with-skills" : ""}.zip`);
    // zip adds to an existing archive instead of replacing it.
    rmSync(zipPath, { force: true });
    execFileSync("zip", ["-q", "-X", "-D", "-r", zipPath, "."], { cwd: stage, stdio: "inherit" });
    return { ...result, zipPath };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const args = { check: false, withSkills: false, authConfigId: process.env.M365_AUTH_CONFIG_ID || undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") args.check = true;
    else if (arg === "--with-skills") args.withSkills = true;
    else if (arg === "--auth-config-id") args.authConfigId = argv[++i];
    else if (arg.startsWith("--auth-config-id=")) args.authConfigId = arg.slice("--auth-config-id=".length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (args.authConfigId !== undefined && !args.authConfigId.trim()) throw new Error("--auth-config-id needs a value");
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.check) {
    const { errors, notices, instructionsLength } = checkM365();
    for (const notice of notices) console.log(`notice: ${notice}`);
    for (const error of errors) console.error(`error: ${error}`);
    if (errors.length) process.exit(1);
    console.log(`microsoft-365 package OK (instructions: ${instructionsLength} of ${MAX_INSTRUCTIONS} characters)`);
    return;
  }
  const result = buildM365(args);
  for (const error of result.errors) console.error(`error: ${error}`);
  if (!result.zipPath) process.exit(1);
  console.log(`wrote ${result.zipPath} (instructions: ${result.instructionsLength} of ${MAX_INSTRUCTIONS} characters)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(1);
  }
}
