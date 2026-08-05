import { readFile, writeFile } from "node:fs/promises";

const CONFIG_PATH = new URL("../skill-app.config.json", import.meta.url);
const repositoryUrl = process.argv[2];
const config = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
const targetUrl = repositoryUrl || config.repository;
const repository = parseRepositoryUrl(targetUrl);

if (!repository) {
  throw new Error("Usage: npm run sync:skill -- https://github.com/owner/repository");
}

const repoData = await fetchRepositoryMetadata(repository);
const branchCandidates = [repoData.default_branch, "master", "main"].filter(Boolean);
let branch = branchCandidates[0];
let readme = "";
for (const candidate of [...new Set(branchCandidates)]) {
  const readmeResponse = await fetch(`https://raw.githubusercontent.com/${repository.fullName}/${encodeURIComponent(candidate)}/README.md`);
  if (readmeResponse.ok) {
    branch = candidate;
    readme = await readmeResponse.text();
    break;
  }
}
const overrides = repositoryUrl ? config.uiOverrides || {} : config.uiOverrides || config.ui || {};

const logoSource = extractLogoSource(readme) || "docs/assets/logo.png";
const nextConfig = {
  ...config,
  repository: repoData.html_url || targetUrl,
  ui: {
    title: overrides.title || extractReadmeTitle(readme) || formatSkillName(repoData.name || repository.name),
    inputHint: overrides.inputHint || repoData.description || extractReadmeDescription(readme) || "Add source material to run this skill.",
    placeholder: overrides.placeholder || "Add source material to run this skill…",
    logoUrl: resolveAssetUrl(logoSource, repository, branch),
    badges: extractBadges(readme, repository)
  }
};

await writeFile(CONFIG_PATH, `${JSON.stringify(nextConfig, null, 2)}\n`);
console.log(`Synced ${nextConfig.repository}`);

function githubHeaders(accept) {
  return {
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "skill-agent-app-template"
  };
}

async function fetchRepositoryMetadata(repository) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repository.fullName}`, {
      headers: githubHeaders("application/vnd.github+json")
    });
    if (response.ok) return response.json();
  } catch {
    // Fall through to the raw README path below.
  }
  return {
    html_url: `https://github.com/${repository.fullName}`,
    name: repository.name,
    default_branch: "master",
    description: ""
  };
}

function parseRepositoryUrl(value) {
  const url = new URL(value);
  if (url.hostname !== "github.com") throw new Error("The Skill repository must be hosted on GitHub.");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 2) throw new Error("The Skill repository URL must include owner and repository.");
  const owner = parts[0];
  const name = parts[1].replace(/\.git$/, "");
  return { owner, name, fullName: `${owner}/${name}` };
}

function resolveAssetUrl(source, repository, branch) {
  if (/^https?:\/\//i.test(source)) return source;
  return `https://raw.githubusercontent.com/${repository.fullName}/${encodeURIComponent(branch)}/${source.replace(/^\//, "")}`;
}

function extractLogoSource(readme) {
  const images = [...readme.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((match) => match[1]);
  return images.find((source) => /logo/i.test(source));
}

function extractBadges(readme, repository) {
  const sources = [...readme.matchAll(/https:\/\/img\.shields\.io\/[^\s"'<> )]+/g)]
    .map((match) => match[0].replaceAll("&amp;", "&"));
  return [...new Set(sources)].slice(0, 8).map((source) => ({
    src: source,
    href: source.includes("github/v/release")
      ? `https://github.com/${repository.fullName}/releases`
      : source.includes("github/sponsors")
        ? `https://github.com/sponsors/${repository.owner}`
        : "",
    alt: "Repository badge"
  }));
}

function extractReadmeTitle(readme) {
  const htmlTitle = readme.match(/<h1[^>]*>\s*([^<]+?)\s*<\/h1>/i)?.[1];
  const markdownTitle = readme.match(/^#\s+(.+)$/m)?.[1];
  return formatSkillName((htmlTitle || markdownTitle || "").replace(/[*_`]/g, "").trim());
}

function extractReadmeDescription(readme) {
  const strongText = readme.match(/<strong>\s*([^<]+?)\s*<\/strong>/i)?.[1];
  const paragraphText = readme.match(/^\s*([^<\n]{40,240})\s*$/m)?.[1];
  const text = (strongText || paragraphText || "").replace(/\s+/g, " ").trim();
  return (text.split(/\s+[—–-]\s+/)[0] || text).slice(0, 180).trim();
}

function formatSkillName(value) {
  const smallWords = new Set(["a", "an", "and", "for", "of", "the", "to"]);
  return String(value || "Skill")
    .replace(/[_\s]+/g, "-")
    .split("-")
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      return index > 0 && smallWords.has(lower) ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("-");
}
