const projectId = process.env.APPS_SCRIPT_PROJECT_ID;
const clientId = process.env.CLASP_CLIENT_ID;
const clientSecret = process.env.CLASP_CLIENT_SECRET;
const refreshToken = process.env.CLASP_REFRESH_TOKEN;

for (const [name, value] of Object.entries({ projectId, clientId, clientSecret, refreshToken })) {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
}

async function request(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.text();
  let data;
  try { data = body ? JSON.parse(body) : {}; } catch { data = { raw: body }; }
  if (!response.ok) {
    throw new Error(`Google API request failed (${response.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

const token = await request("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  }),
});

if (!token.access_token) throw new Error("Google did not return an access token.");

const apiBase = `https://script.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/content`;
const headers = {
  authorization: `Bearer ${token.access_token}`,
  "content-type": "application/json",
};

const project = await request(apiBase, { headers });
const files = Array.isArray(project.files) ? project.files : [];
const source = await (await import("node:fs/promises")).readFile("scripts/gmail-ingest.gs", "utf8");

// Preserve the existing manifest and every other project file. Replace only the
// server-side Code file; add it if the project does not currently contain one.
const codeIndex = files.findIndex((file) => file.name === "Code" && file.type === "SERVER_JS");
const codeFile = { name: "Code", type: "SERVER_JS", source };
if (codeIndex >= 0) files[codeIndex] = codeFile;
else files.push(codeFile);

const result = await request(apiBase, {
  method: "PUT",
  headers,
  body: JSON.stringify({ files }),
});

console.log(`Apps Script project updated. Files submitted: ${files.length}. Project: ${projectId}`);
