// Mosoo's first deployment adapter accepts self-contained Worker modules only.
// Keep this generated snapshot in sync with skill-app.config.json before deploy.
const appConfig = {
  repository: "https://github.com/virgiliojr94/book-to-skill",
  agent: { bindingEnv: "MOSOO_AGENT_URL" },
  ui: {
    title: "Book-to-Skill",
    inputHint: "Turn any technical book, document folder, or collection of sources into a unified agent skill",
    placeholder: "Add source material to run this skill…",
    logoUrl: "https://raw.githubusercontent.com/virgiliojr94/book-to-skill/master/docs/assets/logo.png",
    badges: [
      { src: "https://img.shields.io/github/v/release/virgiliojr94/book-to-skill?style=for-the-badge&color=blueviolet", href: "https://github.com/virgiliojr94/book-to-skill/releases", alt: "Repository badge" },
      { src: "https://img.shields.io/badge/Agent_Skills-Open_Standard-blueviolet?style=for-the-badge", href: "", alt: "Repository badge" },
      { src: "https://img.shields.io/badge/PDF%20%E2%80%A2%20EPUB%20%E2%80%A2%20DOCX%20%E2%80%A2%20MD%20%E2%80%A2%20HTML%20%E2%80%A2%20RTF%20%E2%80%A2%20MOBI-supported-green?style=for-the-badge", href: "", alt: "Repository badge" },
      { src: "https://img.shields.io/badge/License-MIT-blue?style=for-the-badge", href: "", alt: "Repository badge" },
      { src: "https://img.shields.io/github/sponsors/virgiliojr94?style=for-the-badge&color=ea4aaa&logo=githubsponsors&logoColor=white", href: "https://github.com/sponsors/virgiliojr94", alt: "Repository badge" }
    ]
  }
};

const REPOSITORY_URL = appConfig.repository;
const MOSOO_URL = "https://mosoo.ai/";
const MOSOO_ICON_URL = "https://mosoo.ai/favicon.svg";
const DEFAULT_AGENT_BINDING_ENV = appConfig.agent?.bindingEnv || "MOSOO_AGENT_URL";
const UI_CONFIG = { ...(appConfig.ui || {}), ...(appConfig.uiOverrides || {}) };
const MAX_FILE_SIZE = 64 * 1024 * 1024;
const MAX_FILES = 10;
const RUN_TIMEOUT_MS = 5 * 60 * 1000;
const TERMINAL_RUNS = new Set(["completed", "failed", "cancelled", "expired"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return htmlResponse(renderPage(await resolveSkillMetadata()));
    }

    if (request.method === "GET" && url.pathname === "/api/metadata") {
      return jsonResponse(await resolveSkillMetadata());
    }

    if (request.method === "POST" && url.pathname === "/api/run") {
      try {
        return jsonResponse(await handleRun(request, env));
      } catch (error) {
        return jsonResponse(
          {
            error: publicErrorCode(error),
            message: publicErrorMessage(error)
          },
          error.status || 500
        );
      }
    }

    return jsonResponse({ error: "not_found" }, 404);
  }
};

async function handleRun(request, env) {
  const form = await request.formData();
  const message = String(form.get("message") || "").trim();
  const files = form
    .getAll("files")
    .filter((value) => value instanceof File)
    .slice(0, MAX_FILES);

  if (!message && files.length === 0) {
    throw httpError(400, "empty_input", "Add a file or write a message first.");
  }

  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) {
      throw httpError(413, "file_too_large", `${file.name} is larger than 64 MB.`);
    }
  }

  const binding = resolveBinding(env);
  if (binding.kind === "bound") {
    if (files.length > 0) {
      throw httpError(
        503,
        "attachments_not_configured",
        "File and image uploads need the full Mosoo Public Thread API configured on the server."
      );
    }

    const response = await fetch(binding.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ message })
    });
    const data = await readResponse(response);
    if (!response.ok) throw mosooError(response.status, data);

    return {
      threadId: null,
      output: data.reply || data.output || "",
      status: "completed"
    };
  }

  const fileIds = [];
  for (const file of files) {
    const uploaded = await uploadAgentFile(binding, file);
    fileIds.push(readFileId(uploaded));
  }

  const text = message || "Turn the attached source material into a structured skill.";
  const created = await createThread(binding, text, fileIds);
  const threadId = readThreadId(created);
  const result = await waitForRun(binding, threadId, created.run?.id);

  return {
    threadId,
    output: result.run?.finalOutput?.text || "",
    status: result.run?.status || "completed"
  };
}

function resolveBinding(env) {
  const boundUrl = String(env[DEFAULT_AGENT_BINDING_ENV] || env.MOSOO_AGENT_BOOK_TO_SKILL_URL || "").trim();
  const apiBase = String(env.MOSOO_API_BASE || "https://try.mosoo.ai/api/v1").replace(/\/+$/, "");
  const token = String(env.MOSOO_API_TOKEN || "").trim();
  const agentId = String(env.MOSOO_AGENT_ID || "").trim();
  const userId = String(env.MOSOO_USER_ID || "").trim();

  if (token && agentId && userId) {
    return { kind: "public", apiBase, agentId, token, userId };
  }
  if (boundUrl) {
    return { kind: "bound", url: boundUrl };
  }
  throw httpError(500, "agent_not_configured", "The Mosoo Agent is not configured on the server.");
}

async function uploadAgentFile(binding, file) {
  const form = new FormData();
  form.append("file", file, file.name);
  return mosooRequest(binding, `/agents/${encodeURIComponent(binding.agentId)}/files`, {
    method: "POST",
    body: form,
    status: 201
  });
}

async function createThread(binding, text, fileIds) {
  return mosooRequest(binding, `/agents/${encodeURIComponent(binding.agentId)}/threads`, {
    method: "POST",
    idempotencyKey: `book-to-skill-${crypto.randomUUID()}`,
    body: {
      userId: binding.userId,
      ...(fileIds.length > 0
        ? { resources: fileIds.map((fileId) => ({ file_id: fileId, type: "file" })) }
        : {}),
      input: {
        content: [{ text, type: "text" }],
        type: "user.message"
      }
    }
  });
}

async function waitForRun(binding, threadId, runId) {
  const startedAt = Date.now();
  let current;

  while (Date.now() - startedAt < RUN_TIMEOUT_MS) {
    current = await mosooRequest(binding, `/threads/${encodeURIComponent(threadId)}`, { method: "GET" });
    if (current.run && (!runId || current.run.id === runId) && TERMINAL_RUNS.has(current.run.status)) {
      if (current.run.status !== "completed") {
        throw httpError(502, "run_failed", `Mosoo run ${current.run.status}.`);
      }
      return current;
    }
    await delay(1200);
  }

  throw httpError(504, "run_timeout", "Mosoo took too long to finish this run.");
}

async function mosooRequest(binding, path, options) {
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/json");
  if (options.body instanceof FormData) {
    headers.delete("Content-Type");
  } else if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("Authorization", `Bearer ${binding.token}`);
  if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);

  const response = await fetch(`${binding.apiBase}${path}`, {
    method: options.method,
    headers,
    body: options.body instanceof FormData ? options.body : options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const data = await readResponse(response);
  if (!response.ok) throw mosooError(response.status, data);
  return data;
}

async function readResponse(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function readThreadId(data) {
  const id = data.thread?.id || data.data?.thread?.id || data.id;
  if (!id) throw httpError(502, "missing_thread_id", "Mosoo did not return a Thread ID.");
  return id;
}

function readFileId(data) {
  const id = data.file?.id || data.data?.file?.id || data.fileId || data.id;
  if (!id) throw httpError(502, "missing_file_id", "Mosoo did not return a file ID.");
  return id;
}

function mosooError(status, data) {
  const error = new Error(data?.error?.message || data?.message || `Mosoo returned ${status}.`);
  error.status = status;
  error.code = data?.error?.code || "mosoo_error";
  return error;
}

function httpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function publicErrorCode(error) {
  return error.code || (error.status >= 500 ? "server_error" : "request_failed");
}

function publicErrorMessage(error) {
  if (error.code === "deployment_agent_call_timeout") {
    return "The Agent took too long to finish. Try a smaller source or run again.";
  }
  if (error.code === "attachments_not_configured") {
    return "Uploads are not available in this deployment yet.";
  }
  if (error.code === "agent_not_configured") {
    return "The service is not ready yet.";
  }
  if (error.code === "run_timeout") {
    return "The Agent took too long to finish. Try again.";
  }
  if (error.code === "run_failed") {
    return "The Agent could not complete this run.";
  }
  if (error.code === "mosoo_error") return "Mosoo could not complete this request.";
  return error.message || "Request failed.";
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function htmlResponse(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function defaultSkillMetadata() {
  const repository = parseRepositoryUrl(REPOSITORY_URL);
  const displayName = UI_CONFIG.title || formatSkillName(repository?.name || "Skill");
  return {
    repositoryUrl: REPOSITORY_URL,
    repositoryLabel: repository?.fullName.replace("/", " / ") || REPOSITORY_URL,
    displayName,
    description: UI_CONFIG.inputHint || "Add source material to run this skill.",
    placeholder: UI_CONFIG.placeholder || "Add source material to run this skill…",
    logoUrl: UI_CONFIG.logoUrl || (repository ? rawAssetUrl(repository, "master", "docs/assets/logo.png") : ""),
    badges: UI_CONFIG.badges || fallbackBadges(repository)
  };
}

async function resolveSkillMetadata() {
  const fallback = defaultSkillMetadata();
  const repository = parseRepositoryUrl(fallback.repositoryUrl);
  if (!repository) return fallback;

  try {
    const repoData = await fetchJsonWithTimeout(`https://api.github.com/repos/${repository.fullName}`);
    const branch = repoData.default_branch || "main";
    const readmeUrl = `https://raw.githubusercontent.com/${repository.fullName}/${encodeURIComponent(branch)}/README.md`;
    const githubHeaders = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "skill-agent-app-template"
    };
    const readme = await fetchTextWithTimeout(readmeUrl, { Accept: "text/plain", "User-Agent": "skill-agent-app-template" })
      .catch(() => fetchTextWithTimeout(`https://api.github.com/repos/${repository.fullName}/readme`, {
        ...githubHeaders,
        Accept: "application/vnd.github.raw+json"
      }))
      .catch(() => "");
    const logoSource = UI_CONFIG.logoUrl || extractLogoSource(readme);
    const badges = UI_CONFIG.badges || extractBadges(readme, repository);

    return {
      repositoryUrl: repoData.html_url || fallback.repositoryUrl,
      repositoryLabel: repoData.full_name ? repoData.full_name.replace("/", " / ") : fallback.repositoryLabel,
      displayName: UI_CONFIG.title || extractReadmeTitle(readme) || formatSkillName(repoData.name || repository.name),
      description: UI_CONFIG.inputHint || repoData.description || fallback.description,
      placeholder: UI_CONFIG.placeholder || fallback.placeholder,
      logoUrl: logoSource ? resolveAssetUrl(logoSource, repository, branch) : fallback.logoUrl,
      badges: badges.length > 0 ? badges : fallback.badges
    };
  } catch {
    return fallback;
  }
}

async function fetchTextWithTimeout(url, headers = { Accept: "application/vnd.github+json", "User-Agent": "skill-agent-app-template" }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(url, {
      headers: { ...headers, "X-GitHub-Api-Version": "2022-11-28" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}.`);
    return response.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchJsonWithTimeout(url) {
  return JSON.parse(await fetchTextWithTimeout(url));
}

function parseRepositoryUrl(value) {
  try {
    const url = new URL(value);
    if (url.hostname !== "github.com") return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const name = parts[1].replace(/\.git$/, "");
    return { owner, name, fullName: `${owner}/${name}` };
  } catch {
    return null;
  }
}

function rawAssetUrl(repository, branch, source) {
  return `https://raw.githubusercontent.com/${repository.fullName}/${encodeURIComponent(branch)}/${source.replace(/^\//, "")}`;
}

function resolveAssetUrl(source, repository, branch) {
  if (/^https?:\/\//i.test(source)) return source;
  return rawAssetUrl(repository, branch, source);
}

function extractLogoSource(readme) {
  const images = [...readme.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((match) => match[1]);
  return images.find((source) => /logo/i.test(source)) || "docs/assets/logo.png";
}

function extractBadges(readme, repository) {
  const sources = [...readme.matchAll(/https:\/\/img\.shields\.io\/[^\s"'<> )]+/g)]
    .map((match) => match[0].replaceAll("&amp;", "&"));
  const unique = [...new Set(sources)].slice(0, 8);
  return unique.map((source) => ({
    src: source,
    href: source.includes("github/v/release") ? `${REPOSITORY_URL}/releases` : source.includes("github/sponsors") ? `https://github.com/sponsors/${repository.owner}` : "",
    alt: "Repository badge"
  }));
}

function fallbackBadges(repository) {
  if (!repository) return [];
  return [
    {
      src: `https://img.shields.io/github/v/release/${repository.fullName}?style=for-the-badge&color=blueviolet`,
      href: `${REPOSITORY_URL}/releases`,
      alt: "Latest release"
    },
    {
      src: "https://img.shields.io/badge/License-MIT-blue?style=for-the-badge",
      href: "",
      alt: "MIT License"
    }
  ];
}

function extractReadmeTitle(readme) {
  const htmlTitle = readme.match(/<h1[^>]*>\s*([^<]+?)\s*<\/h1>/i)?.[1];
  const markdownTitle = readme.match(/^#\s+(.+)$/m)?.[1];
  return formatSkillName((htmlTitle || markdownTitle || "").replace(/[*_`]/g, "").trim());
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

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderBadgeMarkup(badge) {
  const image = `<img src="${escapeHtml(badge.src)}" alt="${escapeHtml(badge.alt || "Repository badge")}" />`;
  return badge.href ? `<a href="${escapeHtml(badge.href)}" target="_blank" rel="noreferrer">${image}</a>` : image;
}

function renderPage(metadata = defaultSkillMetadata()) {
  const repositoryUrl = escapeHtml(metadata.repositoryUrl);
  const repositoryLabel = escapeHtml(metadata.repositoryLabel);
  const displayName = escapeHtml(metadata.displayName);
  const logoUrl = escapeHtml(metadata.logoUrl);
  const description = escapeHtml(metadata.description);
  const placeholder = escapeHtml(metadata.placeholder);
  const badges = metadata.badges.map(renderBadgeMarkup).join("");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${displayName}</title>
    <style>
      :root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1f2328; background: #fff; }
      * { box-sizing: border-box; }
      body { margin: 0; min-height: 100dvh; background: #fff; }
      a { color: #0969da; text-decoration: none; }
      a:hover { text-decoration: underline; }
      .topbar { height: 64px; border-bottom: 1px solid #d0d7de; display: flex; align-items: center; justify-content: space-between; padding: 0 32px; }
      .brand { display: inline-flex; align-items: center; gap: 9px; }
      .brand { color: #1f2328; font-weight: 600; letter-spacing: -0.01em; }
      .github-icon { width: 18px; height: 18px; border-radius: 4px; }
      .powered-by { display: inline-flex; align-items: center; gap: 7px; color: #57606a; font-size: 13px; }
      .powered-by:hover { color: #0969da; text-decoration: none; }
      .mosoo-icon { width: 18px; height: 18px; border-radius: 50%; }
      main { width: min(880px, calc(100% - 32px)); min-height: calc(100dvh - 64px); margin: 0 auto; display: flex; flex-direction: column; justify-content: center; padding: 36px 0 44px; }
      .hero { text-align: center; margin-bottom: 22px; }
      .hero-logo-v2 { display: block; width: 86px; height: 86px; object-fit: contain; margin: 0 auto 18px; }
      .intro { margin-bottom: 18px; }
      h1 { font-size: 26px; line-height: 1.25; font-weight: 600; margin: 0 0 7px; letter-spacing: -0.02em; }
      .intro p { max-width: 620px; margin: 0 auto; color: #656d76; font-size: 14px; line-height: 1.5; }
      .composer { border: 1px solid #d0d7de; border-radius: 6px; overflow: hidden; background: #fff; }
      textarea { display: block; width: 100%; min-height: 180px; resize: vertical; border: 0; padding: 16px; font: inherit; font-size: 15px; line-height: 1.55; color: #1f2328; outline: none; }
      textarea::placeholder { color: #8c959f; }
      .composer-footer { min-height: 52px; border-top: 1px solid #d8dee4; background: #f6f8fa; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px 8px 14px; }
      .actions { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .attach { display: inline-flex; align-items: center; gap: 6px; color: #57606a; cursor: pointer; font-size: 13px; white-space: nowrap; }
      .attach-icon { font-size: 16px; line-height: 1; }
      .attach:hover { color: #0969da; }
      input[type=file] { display: none; }
      .files { display: flex; flex-wrap: wrap; gap: 5px; }
      .file { max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid #d0d7de; border-radius: 4px; padding: 3px 7px; color: #57606a; background: #fff; font-size: 12px; }
      button { border: 1px solid rgba(27, 31, 36, 0.15); border-radius: 6px; background: #1f883d; color: #fff; font: inherit; font-size: 14px; font-weight: 600; padding: 6px 14px; cursor: pointer; white-space: nowrap; }
      button:hover { background: #1a7f37; }
      button:disabled { opacity: .6; cursor: wait; }
      .status { min-height: 22px; margin-top: 12px; color: #656d76; font-size: 13px; }
      .status.error { color: #cf222e; }
      .result { margin-top: 22px; border: 1px solid #d0d7de; border-radius: 6px; overflow: hidden; }
      .result-label { padding: 9px 14px; border-bottom: 1px solid #d8dee4; background: #f6f8fa; color: #57606a; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }
      pre { margin: 0; padding: 16px; max-height: 42dvh; overflow: auto; white-space: pre-wrap; word-break: break-word; font: 13px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }
      footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 9px 14px; margin-top: 8px; color: #656d76; font-size: 12px; }
      .badges { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 5px; }
      .badges img { height: 28px; }
      @media (max-width: 600px) { .topbar { padding: 0 16px; } main { width: min(100% - 24px, 880px); padding-top: 28px; } .composer-footer { align-items: flex-start; } .actions { flex-wrap: wrap; } }
    </style>
  </head>
  <body>
    <header class="topbar">
      <a class="brand" href="${repositoryUrl}" target="_blank" rel="noreferrer">
        <img class="github-icon" src="https://github.com/favicon.ico" alt="" width="18" height="18" />
        <span>${repositoryLabel}</span>
      </a>
      <a class="powered-by" href="${MOSOO_URL}" target="_blank" rel="noreferrer">
        <img class="mosoo-icon" src="${MOSOO_ICON_URL}" alt="" width="18" height="18" />
        <span>Powered by Mosoo</span>
      </a>
    </header>
    <main>
      <div class="hero">
        <img class="hero-logo-v2" src="${logoUrl}" alt="${displayName}" width="86" height="86" decoding="async" />
        <div class="intro">
          <h1>${displayName}</h1>
          <p>The online version of ${displayName}. ${description}</p>
        </div>
      </div>
      <form class="composer" id="composer">
        <textarea id="message" name="message" placeholder="${placeholder}" aria-label="Source material"></textarea>
        <div class="composer-footer">
          <div class="actions">
            <label class="attach" for="files"><span class="attach-icon" aria-hidden="true">📎</span><span>Attach files</span></label>
            <input id="files" name="files" type="file" multiple accept=".pdf,.epub,.docx,.html,.md,.txt,.rtf,.mobi,.azw,.azw3,image/*" />
            <div class="files" id="files-list" aria-live="polite"></div>
          </div>
          <button id="submit" type="submit">Run</button>
        </div>
      </form>
      <div class="status" id="status" role="status" aria-live="polite"></div>
      <section class="result" id="result" hidden>
        <div class="result-label">Result</div>
        <pre id="output"></pre>
      </section>
      <footer>
        <div class="badges">${badges}</div>
      </footer>
    </main>
    <script>
      const form = document.querySelector('#composer');
      const input = document.querySelector('#files');
      const filesList = document.querySelector('#files-list');
      const status = document.querySelector('#status');
      const result = document.querySelector('#result');
      const output = document.querySelector('#output');
      const submit = document.querySelector('#submit');

      input.addEventListener('change', () => {
        filesList.replaceChildren(...Array.from(input.files || []).map((file) => {
          const item = document.createElement('span');
          item.className = 'file';
          item.textContent = file.name;
          return item;
        }));
      });

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const files = Array.from(input.files || []);
        const message = document.querySelector('#message').value.trim();
        if (!message && files.length === 0) {
          status.className = 'status error';
          status.textContent = 'Add a file or write a message first.';
          return;
        }

        submit.disabled = true;
        status.className = 'status';
        status.textContent = 'Working…';
        result.hidden = true;

        const body = new FormData();
        body.append('message', message);
        files.forEach((file) => body.append('files', file, file.name));

        try {
          const response = await fetch('/api/run', { method: 'POST', body });
          const data = await response.json();
          if (!response.ok) throw new Error(data.message || 'Request failed.');
          output.textContent = data.output || 'The Agent completed without text output.';
          result.hidden = false;
          status.textContent = 'Done.';
        } catch (error) {
          status.className = 'status error';
          status.textContent = error.message || 'Request failed.';
        } finally {
          submit.disabled = false;
        }
      });
    </script>
  </body>
</html>`;
}
