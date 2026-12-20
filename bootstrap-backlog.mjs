import fs from 'node:fs';

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
if (!token || !repo) {
  console.error('Missing GITHUB_TOKEN or GITHUB_REPOSITORY');
  process.exit(1);
}

const API = `https://api.github.com/repos/${repo}`;
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gh(path, options = {}) {
  const res = await fetch(`${API}${path}`, { ...options, headers });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub API ${options.method || 'GET'} ${path} failed (${res.status}): ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

async function listAll(path) {
  const items = [];
  let page = 1;
  while (true) {
    const sep = path.includes('?') ? '&' : '?';
    const batch = await gh(`${path}${sep}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) break;
    page += 1;
  }
  return items;
}

const data = JSON.parse(fs.readFileSync('./backlog-issues.json', 'utf8'));
console.log(`Bootstrapping ${repo}: ${data.labels.length} labels, ${data.epics.length} epics, ${data.tasks.length} tasks`);

const existingLabels = new Map((await listAll('/labels')).map((l) => [l.name.toLowerCase(), l]));
for (const lbl of data.labels) {
  if (!existingLabels.has(lbl.name.toLowerCase())) {
    await gh('/labels', { method: 'POST', body: JSON.stringify(lbl) });
    console.log(`Created label: ${lbl.name}`);
    await sleep(200);
  }
}

const existingMilestones = new Map((await listAll('/milestones?state=all')).map((m) => [m.title, m.number]));
for (const epic of data.epics) {
  if (!existingMilestones.has(epic.milestone)) {
    const created = await gh('/milestones', {
      method: 'POST',
      body: JSON.stringify({ title: epic.milestone, description: epic.goal }),
    });
    existingMilestones.set(epic.milestone, created.number);
    console.log(`Created milestone: ${epic.milestone}`);
    await sleep(250);
  }
}

const existingIssues = new Map((await listAll('/issues?state=all')).map((i) => [i.title, i.number]));

for (const epic of data.epics) {
  if (!existingIssues.has(epic.title)) {
    const created = await gh('/issues', {
      method: 'POST',
      body: JSON.stringify({
        title: epic.title,
        body: epic.body,
        labels: epic.labels,
        milestone: existingMilestones.get(epic.milestone),
      }),
    });
    existingIssues.set(epic.title, created.number);
    console.log(`Created Epic #${created.number}: ${epic.title}`);
    await sleep(400);
  }
}

for (const task of data.tasks) {
  if (!existingIssues.has(task.title)) {
    const created = await gh('/issues', {
      method: 'POST',
      body: JSON.stringify({
        title: task.title,
        body: task.body,
        labels: task.labels,
        milestone: existingMilestones.get(task.milestone),
      }),
    });
    existingIssues.set(task.title, created.number);
    console.log(`Created Task #${created.number}: ${task.title}`);
    await sleep(400);
  }
}

console.log('Bootstrap complete!');
