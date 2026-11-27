import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

let root: string;
test.beforeAll(async ({}, info) => {
  root = path.join(info.project.outputDir, "repair-data");
  await mkdir(path.join(root, "designs"), { recursive: true });
  await cp("data/catalog", path.join(root, "catalog"), { recursive: true });
});
test.afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });
const design = (id: string, name: string) => JSON.stringify({ id, name, units: "mm", parts: [] });

test("409 后取消重读保留完整修复稿；确认才替换，后续撤销以最新文件为准", async ({ page }) => {
  const id = "repair-conflict";
  const file = path.join(root, "designs", `${id}.json`);
  await writeFile(file, "{打开时的坏文件");
  await page.goto(`/projects/${id}`);
  const editor = page.getByRole("textbox", { name: "设计 JSON 原文" });
  const draft = design(id, "希望保留的修复稿");
  await editor.fill(draft);
  const external = "{另一位编辑者的原文";
  await writeFile(file, external);
  await page.getByRole("button", { name: "修复并保存" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "文件已被其他客户端修改" })).toBeVisible();
  await page.getByRole("button", { name: "重新读取" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(editor).toHaveValue(draft);
  expect(await readFile(file, "utf8")).toBe(external);
  await page.getByRole("button", { name: "重新读取" }).click();
  await dialog.getByRole("button", { name: "放弃并重新读取" }).click();
  await expect(editor).toHaveValue(external);
  await editor.fill("{再次修改");
  await page.getByRole("button", { name: "放弃修改" }).click();
  await dialog.getByRole("button", { name: "放弃修改" }).click();
  await expect(editor).toHaveValue(external);
});

test("重读等待期间有新输入时不采用迟到的磁盘原文或指纹", async ({ page }) => {
  const id = "repair-reload";
  const file = path.join(root, "designs", `${id}.json`);
  await writeFile(file, "{旧原文");
  await page.goto(`/projects/${id}`);
  const editor = page.getByRole("textbox", { name: "设计 JSON 原文" });
  await expect(editor).toHaveValue("{旧原文");
  await writeFile(file, "{磁盘新原文");
  const release = Promise.withResolvers<void>();
  await page.route(`**/api/projects/${id}?raw=true`, async (route) => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await page.getByRole("button", { name: "重新读取" }).click();
    await expect(page.getByRole("button", { name: "读取中…" })).toBeVisible();
    await editor.fill(design(id, "读取期间的草稿"));
  } finally { release.resolve(); }
  await expect(page.getByRole("status")).toContainText("未替换修复稿");
  await expect(editor).toHaveValue(design(id, "读取期间的草稿"));
  await page.getByRole("button", { name: "修复并保存" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "文件已被其他客户端修改" })).toBeVisible();
  expect(await readFile(file, "utf8")).toBe("{磁盘新原文");
});

test("保存 A 已落盘但回执未到时编辑 B：保留 B，下次用新指纹保存并打开工作台", async ({ page }) => {
  const id = "repair-pending";
  const file = path.join(root, "designs", `${id}.json`);
  await writeFile(file, "{待修复");
  await page.goto(`/projects/${id}`);
  const editor = page.getByRole("textbox", { name: "设计 JSON 原文" });
  const save = page.getByRole("button", { name: "修复并保存" });
  await editor.fill(design(id, "A"));
  const release = Promise.withResolvers<void>();
  await page.route(`**/api/projects/${id}`, async (route) => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await save.click();
    await expect.poll(async () => (await readFile(file, "utf8")).includes('"name": "A"')).toBe(true);
    await editor.fill("{仍在输入的 B");
  } finally { release.resolve(); }
  await expect(page.getByRole("status")).toContainText("尚未保存");
  await expect(editor).toHaveValue("{仍在输入的 B");
  await editor.fill(design(id, "B"));
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "B", exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ name: "B", revision: 2 });
});
