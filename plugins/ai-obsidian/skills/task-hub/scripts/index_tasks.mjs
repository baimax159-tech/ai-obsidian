#!/usr/bin/env node
/** Read planned task records before AI matches and consolidates new work. Never writes files. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function parseTasks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const tasks = [];
  const stack = [];
  let project = null;
  const close = (task, end) => {
    task.end_line = end;
    task.raw = lines.slice(task.line - 1, end).join("\n");
  };
  for (const [index, line] of lines.entries()) {
    if (/^#{1,2}\s+/.test(line)) {
      while (stack.length) close(stack.pop(), index);
      project = /^##\s+(.+?)\s*$/.exec(line)?.[1] || null;
    }
    const match = /^(\s*)-\s+\[([ xX/?])\]\s+(.+)$/.exec(line);
    const indent = /^\s*/.exec(line)[0].replaceAll("\t", "    ").length;
    if (match) {
      while (stack.length && stack.at(-1).indent >= indent) close(stack.pop(), index);
      const body = match[3];
      const footnote = /\^\[(.*)\]/.exec(body);
      const oldNote = /备注[:：]\s*(.+)$/.exec(body.replace(/\^\[.*\]/, ""));
      const task = {
        project,
        task_id: /\s\^(task-[A-Za-z0-9-]+)\s*$/.exec(body)?.[1] || null,
        title: body.replace(/\^\[.*\]/, "").replace(/备注[:：].*$/, "")
          .replace(/\s\^task-[A-Za-z0-9-]+\s*$/, "")
          .replace(/#project\/[^\s]+/g, "").replace(/[🛫📅✅]\s*\d{4}-\d{2}-\d{2}/gu, "")
          .replace(/[⏫🔺🔼🔽]/gu, "").trim(),
        status: match[2].toLowerCase(),
        start_date: /🛫\s*(\d{4}-\d{2}-\d{2})/u.exec(body)?.[1] || null,
        planned_end_date: /📅\s*(\d{4}-\d{2}-\d{2})/u.exec(body)?.[1] || null,
        completed_date: /✅\s*(\d{4}-\d{2}-\d{2})/u.exec(body)?.[1] || null,
        line: index + 1,
        parent_line: stack.at(-1)?.line || null,
        indent,
        notes: [footnote?.[1], oldNote?.[1]].filter(Boolean),
        progress: [],
      };
      tasks.push(task);
      stack.push(task);
    } else if (line.trim() && stack.length) {
      while (stack.length && stack.at(-1).indent >= indent) close(stack.pop(), index);
      const owner = stack.at(-1);
      const note = /^\s*(?:-\s+|>\s*)(.+)$/.exec(line)?.[1];
      if (owner && note) {
        const progress = /^(\d{4}-\d{2}-\d{2})[:：]\s*(.+)$/.exec(note);
        if (progress) owner.progress.push({ date: progress[1], text: progress[2] });
        else owner.notes.push(note);
      }
    }
  }
  while (stack.length) close(stack.pop(), lines.length);
  return tasks;
}

export function indexTasks(vaultRoot) {
  const root = path.resolve(vaultRoot);
  if (!fs.statSync(root).isDirectory()) throw new Error("task vault root must be a directory");
  const taskRoot = path.join(root, "任务");
  const tasks = [];
  if (fs.existsSync(taskRoot)) {
    const years = fs.readdirSync(taskRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^\d{4}$/.test(entry.name)).map(entry => entry.name).sort();
    for (const year of years) {
      const file = path.join(taskRoot, year, "计划中.md");
      if (!fs.existsSync(file)) continue;
      tasks.push(...parseTasks(fs.readFileSync(file, "utf8")).map(task => ({
        ...task, file,
      })));
    }
  }
  return { vault_root: root, projects: [...new Set(tasks.map(task => task.project).filter(Boolean))].sort(), tasks };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error("usage: index_tasks.mjs <task-vault-root>");
    process.stdout.write(JSON.stringify(indexTasks(process.argv[2]), null, 2) + "\n");
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }
}
